-- Milestone 5: what happens when SES tells us (through SNS) that a mail was delivered, bounced, or complained about.
-- One function, for the SERVICE ROLE only (the Next.js webhook, after the SNS signature has been verified).
--
-- Rules (ARCHITECTURE section 5, D-002, D-003):
--  * Only a recipient row we sent can be changed. It is found by SES's MessageId, or, as a fallback, by our own
--    recipient_id tag. Nothing is ever matched on an address.
--  * Hard bounce and complaint: the recipient row gets that status, the person gets that status, the address goes on
--    the suppression list (it is never mailed again, no import brings it back), and every mail still waiting for this
--    person in any campaign becomes 'skipped'.
--  * Soft (transient) bounce: only recorded. SES retries by itself.
--  * Idempotent: SNS delivers at least once, so the same event twice changes nothing the second time.
--  * Statuses never go "backwards": a delivered mail is not turned back into 'sent', a complaint is not overwritten.
--  * provider_events keeps a SANITISED payload (no addresses, headers or bodies) and when it was processed.

create function public.apply_provider_event(
  p_kind text, p_message_id text, p_recipient_tag uuid default null, p_safe jsonb default '{}'::jsonb)
returns text language plpgsql security definer set search_path = '' as $$
declare
  r record;
  s record;
  n integer;
  v_new public.recipient_status;
begin
  if p_kind not in ('delivery', 'bounce_hard', 'bounce_soft', 'complaint', 'reject') then
    raise exception 'bad_kind' using errcode = '22023';
  end if;
  if p_message_id is null or char_length(p_message_id) not between 5 and 200 or p_message_id ~ '[\r\n]' then
    raise exception 'bad_message_id' using errcode = '22023';
  end if;
  if jsonb_typeof(p_safe) is distinct from 'object' or octet_length(p_safe::text) > 2000 then
    raise exception 'bad_payload' using errcode = '22023';
  end if;

  select cr.id, cr.tenant_id, cr.subscriber_id, cr.status into r
    from public.campaign_recipients cr
   where cr.provider_message_id = p_message_id
   order by cr.updated_at desc limit 1
     for update;
  if not found and p_recipient_tag is not null then
    select cr.id, cr.tenant_id, cr.subscriber_id, cr.status into r
      from public.campaign_recipients cr
     where cr.id = p_recipient_tag and cr.status in ('sending', 'sent', 'unknown')
       and cr.provider_message_id is null
       for update;
    if found then update public.campaign_recipients set provider_message_id = p_message_id where id = r.id; end if;
  end if;

  if not found then
    insert into public.provider_events (tenant_id, provider, raw_payload, processed_at)
      values (null, 'ses', p_safe || jsonb_build_object('outcome', 'unmapped'), now());
    return 'unmapped';
  end if;

  insert into public.provider_events (tenant_id, provider, raw_payload, processed_at)
    values (r.tenant_id, 'ses', p_safe, now());

  if p_kind = 'bounce_soft' then return 'recorded'; end if;

  if p_kind = 'delivery' then
    update public.campaign_recipients set status = 'delivered', updated_at = now()
     where id = r.id and status in ('sending', 'sent', 'unknown');
    get diagnostics n = row_count;
    return case when n > 0 then 'applied' else 'ignored' end;
  end if;

  if p_kind = 'reject' then
    update public.campaign_recipients set status = 'rejected', updated_at = now()
     where id = r.id and status in ('sending', 'sent', 'unknown');
    get diagnostics n = row_count;
    return case when n > 0 then 'applied' else 'ignored' end;
  end if;

  -- bounce_hard or complaint
  v_new := case p_kind when 'complaint' then 'complained' else 'bounced' end;
  update public.campaign_recipients set status = v_new, updated_at = now()
   where id = r.id and (
     (p_kind = 'bounce_hard' and status in ('sending', 'sent', 'delivered', 'unknown')) or
     (p_kind = 'complaint' and status in ('sending', 'sent', 'delivered', 'unknown', 'bounced')));
  get diagnostics n = row_count;

  if r.subscriber_id is not null then
    select sub.id, sub.status, sub.email_hash into s
      from public.subscribers sub where sub.id = r.subscriber_id and sub.tenant_id = r.tenant_id for update;
    if found then
      if p_kind = 'bounce_hard' and s.status in ('active', 'inactive') then
        update public.subscribers set status = 'bounced', status_changed_at = now() where id = s.id;
        insert into public.audit_log (tenant_id, user_id, action, target) values (r.tenant_id, null, 'subscriber.bounced', s.id::text);
      elsif p_kind = 'complaint' and s.status in ('active', 'inactive', 'bounced') then
        update public.subscribers set status = 'complained', status_changed_at = now() where id = s.id;
        insert into public.audit_log (tenant_id, user_id, action, target) values (r.tenant_id, null, 'subscriber.complained', s.id::text);
      end if;
      insert into public.suppressions (tenant_id, email_hash, reason)
        values (r.tenant_id, s.email_hash, case p_kind when 'complaint' then 'complained' else 'bounced' end)
        on conflict do nothing;
      update public.campaign_recipients set status = 'skipped', updated_at = now()
       where subscriber_id = s.id and tenant_id = r.tenant_id and status = 'queued';
    end if;
  end if;
  return case when n > 0 then 'applied' else 'ignored' end;
end $$;

revoke all on function public.apply_provider_event(text, text, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.apply_provider_event(text, text, uuid, jsonb) to service_role;
