-- Milestone 4, part 2 (database side): queue a campaign, freeze its content, pause/resume/cancel.
-- Nothing here sends anything. Needs 0010 to be committed first.
--
-- Rules (D-002, D-031, D-032, D-033, ARCHITECTURE section 4):
--  * Only staff with accepted terms AND a two-step login (aal2) can queue. Checked here, not only in the app.
--  * Recipients come from the same condition as campaign_audience (Q3 c), minus suppressions, in ONE transaction.
--  * The user states how many recipients they saw; if the list changed since, nothing is queued (audience_changed).
--  * Double click = same campaign, no second set of recipients.
--  * The daily limit counts everything queued or sent the last 24 hours for the association.
--  * html/text_body are never written by users. The server renders them from the frozen source and stores them
--    once through freeze_campaign_content, which only the service role can call.

-- ---------------------------------------------------------------------------------------------
-- 1. Queue a campaign.
-- ---------------------------------------------------------------------------------------------
create function public.queue_campaign(p_tenant uuid, p_campaign uuid, p_expected_count integer)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  c public.campaigns%rowtype;
  v_limit integer;
  v_used integer;
  v_n integer;
begin
  perform private.assert_staff(p_tenant);
  perform private.assert_terms(p_tenant);
  if not private.is_aal2() then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_expected_count is null or p_expected_count < 0 then raise exception 'bad_count' using errcode = '22023'; end if;

  select * into c from public.campaigns where id = p_campaign and tenant_id = p_tenant for update;
  if not found then raise exception 'forbidden' using errcode = '42501'; end if;

  -- Already queued (double click, retry): answer the same, change nothing.
  if c.status <> 'draft' then
    return jsonb_build_object('campaign_id', c.id, 'recipients', c.recipient_count, 'already_queued', true, 'status', c.status);
  end if;

  if btrim(c.subject) = '' then raise exception 'subject_required' using errcode = 'P0001'; end if;
  if btrim(coalesce(c.body_json ->> 'source', '')) = '' then raise exception 'body_required' using errcode = 'P0001'; end if;

  -- Serialise queueing per association so two campaigns cannot both slip under the daily limit.
  perform 1 from public.tenants where id = p_tenant for update;

  select count(*) into v_n from public.subscribers s
   where s.tenant_id = p_tenant and s.status = 'active' and s.source in ('form', 'import')
     and not exists (select 1 from public.suppressions x where x.tenant_id = p_tenant and x.email_hash = s.email_hash);
  if v_n = 0 then raise exception 'no_recipients' using errcode = 'P0001'; end if;
  if v_n <> p_expected_count then raise exception 'audience_changed' using errcode = 'P0001'; end if;

  select daily_send_limit into v_limit from public.tenants where id = p_tenant;
  select coalesce(sum(case when k.status = 'cancelled'
                           then (select count(*) from public.campaign_recipients r
                                  where r.campaign_id = k.id and r.status in ('sent','delivered','bounced','complained','unknown','sending'))
                           else k.recipient_count end), 0)::integer
    into v_used from public.campaigns k
   where k.tenant_id = p_tenant and k.status <> 'draft' and k.approved_at > now() - interval '24 hours';
  if v_used + v_n > v_limit then raise exception 'daily_limit_exceeded' using errcode = 'P0001'; end if;

  insert into public.campaign_recipients (tenant_id, campaign_id, subscriber_id, status)
  select p_tenant, c.id, s.id, 'queued' from public.subscribers s
   where s.tenant_id = p_tenant and s.status = 'active' and s.source in ('form', 'import')
     and not exists (select 1 from public.suppressions x where x.tenant_id = p_tenant and x.email_hash = s.email_hash);

  update public.campaigns set status = 'queued', approved_by = auth.uid(), approved_at = now(), recipient_count = v_n
   where id = c.id;
  perform private.audit(p_tenant, 'campaign.queued', c.id::text || ' n=' || v_n);
  return jsonb_build_object('campaign_id', c.id, 'recipients', v_n, 'already_queued', false, 'status', 'queued');
end $$;

-- ---------------------------------------------------------------------------------------------
-- 2. Freeze the rendered content, once. Service role only (the server renders it with our renderer).
-- ---------------------------------------------------------------------------------------------
create function public.freeze_campaign_content(p_campaign uuid, p_html text, p_text text)
returns void language plpgsql security definer set search_path = '' as $$
declare c public.campaigns%rowtype;
begin
  select * into c from public.campaigns where id = p_campaign for update;
  if not found then raise exception 'not_found' using errcode = 'P0002'; end if;
  if c.status <> 'queued' then raise exception 'not_queued' using errcode = 'P0001'; end if;
  if c.html is not null or c.text_body is not null then raise exception 'already_frozen' using errcode = 'P0001'; end if;
  if p_html is null or p_text is null or btrim(p_html) = '' or btrim(p_text) = '' then raise exception 'content_required' using errcode = '22023'; end if;
  if char_length(p_html) > 200000 or char_length(p_text) > 100000 then raise exception 'content_too_large' using errcode = '22023'; end if;
  update public.campaigns set html = p_html, text_body = p_text where id = c.id;
  insert into public.audit_log (tenant_id, user_id, action, target) values (c.tenant_id, null, 'campaign.frozen', c.id::text);
end $$;

-- ---------------------------------------------------------------------------------------------
-- 3. Pause, resume, cancel. Pause and cancel only REDUCE what is sent, so they need staff but not the terms
--    (same thinking as deactivating an address). Resume lets mail go out again, so it needs the full set.
-- ---------------------------------------------------------------------------------------------
create function public.set_campaign_state(p_campaign uuid, p_action text)
returns text language plpgsql security definer set search_path = '' as $$
declare c public.campaigns%rowtype;
begin
  select * into c from public.campaigns where id = p_campaign for update;
  if not found then raise exception 'forbidden' using errcode = '42501'; end if;
  perform private.assert_staff(c.tenant_id);
  if p_action not in ('pause', 'resume', 'cancel') then raise exception 'bad_action' using errcode = '22023'; end if;

  if p_action = 'pause' then
    if c.status = 'paused' then return 'paused'; end if;
    if c.status not in ('queued', 'sending') then raise exception 'bad_state' using errcode = 'P0001'; end if;
    update public.campaigns set status = 'paused' where id = c.id;
  elsif p_action = 'resume' then
    perform private.assert_terms(c.tenant_id);
    if not private.is_aal2() then raise exception 'forbidden' using errcode = '42501'; end if;
    if c.status in ('queued', 'sending') then return c.status::text; end if;
    if c.status <> 'paused' then raise exception 'bad_state' using errcode = 'P0001'; end if;
    update public.campaigns set status = 'queued' where id = c.id;
  else
    if c.status = 'cancelled' then return 'cancelled'; end if;
    if c.status not in ('queued', 'sending', 'paused') then raise exception 'bad_state' using errcode = 'P0001'; end if;
    update public.campaigns set status = 'cancelled' where id = c.id;
    -- Rows nobody has started on will never be sent. Rows in flight stay as they are: the provider may already have them.
    update public.campaign_recipients set status = 'cancelled', updated_at = now() where campaign_id = c.id and status = 'queued';
  end if;
  perform private.audit(c.tenant_id, 'campaign.' || p_action, c.id::text);
  return (select status::text from public.campaigns where id = c.id);
end $$;

revoke all on function public.queue_campaign(uuid, uuid, integer), public.freeze_campaign_content(uuid, text, text),
  public.set_campaign_state(uuid, text) from public, anon, authenticated;
grant execute on function public.queue_campaign(uuid, uuid, integer), public.set_campaign_state(uuid, text) to authenticated, service_role;
grant execute on function public.freeze_campaign_content(uuid, text, text) to service_role;
