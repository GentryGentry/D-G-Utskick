-- Milestone 4, part 3: what the sending worker and the unsubscribe page need from the database.
-- Every function here is for the SERVICE ROLE only (the Next.js server). Users and anon cannot call them.
-- No migration 0010/0011 content is changed. Nothing here sends anything by itself.
--
-- Rules (D-002, D-007, D-034):
--  * AT MOST ONCE per recipient: a row goes queued -> sending in the same transaction that hands it to the worker,
--    BEFORE any mail is sent. A crash afterwards leaves it 'sending'; after 10 minutes it becomes 'unknown' and is
--    never retried automatically.
--  * Two workers at the same time never get the same row (FOR UPDATE SKIP LOCKED).
--  * Pausing or cancelling a campaign and claiming rows take locks on the same campaign row, so a pause is honoured.
--  * Nothing is sent before the content is frozen (campaigns.html is not null).
--  * Before each mail the person is checked again: not active or suppressed now => 'skipped', no mail.
--  * The unsubscribe function answers nothing about whether an address existed.

-- ---------------------------------------------------------------------------------------------
-- 1. Campaigns that are queued but whose content has not been frozen yet (the server renders and freezes them).
-- ---------------------------------------------------------------------------------------------
create function public.worker_campaigns_to_freeze(p_limit integer default 20)
returns table (campaign_id uuid, body_source text)
language sql stable security definer set search_path = '' as $$
  select c.id, c.body_json ->> 'source'
    from public.campaigns c
   where c.status = 'queued' and c.html is null and c.text_body is null
   order by c.approved_at
   limit least(greatest(coalesce(p_limit, 20), 1), 100)
$$;

-- ---------------------------------------------------------------------------------------------
-- 2. Claim a batch of recipients to send to.
-- ---------------------------------------------------------------------------------------------
create function public.claim_recipients(p_limit integer default 20)
returns table (
  recipient_id uuid, campaign_id uuid, tenant_id uuid, email text, first_name text,
  subject text, html text, text_body text,
  sender_name text, reply_to text, footer_text text, association_name text)
language plpgsql security definer set search_path = '' as $$
declare
  r record;
  s record;
  v_limit integer := least(greatest(coalesce(p_limit, 20), 1), 100);
begin
  -- Rows that were handed out more than 10 minutes ago and never reported back: outcome unknown (D-002).
  update public.campaign_recipients set status = 'unknown', updated_at = now()
   where status = 'sending' and claimed_at < now() - interval '10 minutes';

  for r in
    select cr.id as rid, cr.campaign_id as cid, cr.tenant_id as tid, cr.subscriber_id as sid
      from public.campaign_recipients cr
      join public.campaigns c on c.id = cr.campaign_id and c.tenant_id = cr.tenant_id
     where cr.status = 'queued' and c.status in ('queued', 'sending') and c.html is not null and c.text_body is not null
     order by cr.updated_at, cr.id
     limit v_limit
       for update of cr skip locked
       for share of c skip locked
  loop
    select sub.email, sub.first_name, sub.status, sub.email_hash into s
      from public.subscribers sub where sub.id = r.sid and sub.tenant_id = r.tid for share;

    if not found or s.status <> 'active'
       or exists (select 1 from public.suppressions x where x.tenant_id = r.tid and x.email_hash = s.email_hash) then
      update public.campaign_recipients set status = 'skipped', updated_at = now() where id = r.rid;
      continue;
    end if;

    update public.campaign_recipients
       set status = 'sending', attempts = attempts + 1, claimed_at = now(), updated_at = now()
     where id = r.rid;
    update public.campaigns set status = 'sending' where id = r.cid and status = 'queued';

    return query
      select r.rid, r.cid, r.tid, s.email, s.first_name,
             c.subject, c.html, c.text_body, t.sender_name, t.reply_to, t.footer_text, t.name
        from public.campaigns c join public.tenants t on t.id = c.tenant_id
       where c.id = r.cid;
  end loop;
end $$;

-- ---------------------------------------------------------------------------------------------
-- 3. Report the outcome of one send. Only a row the worker is working on (sending) or that was already marked
--    unknown because it took too long can be settled. Returns whether anything changed.
-- ---------------------------------------------------------------------------------------------
create function public.complete_recipient(p_id uuid, p_status text, p_message_id text default null)
returns boolean language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  if p_status not in ('sent', 'rejected', 'failed', 'unknown') then raise exception 'bad_status' using errcode = '22023'; end if;
  if p_message_id is not null and (char_length(p_message_id) > 200 or p_message_id ~ '[\r\n]') then
    raise exception 'bad_message_id' using errcode = '22023';
  end if;
  update public.campaign_recipients
     set status = p_status::public.recipient_status, provider_message_id = p_message_id, updated_at = now()
   where id = p_id and status in ('sending', 'unknown');
  get diagnostics n = row_count;
  return n > 0;
end $$;

-- ---------------------------------------------------------------------------------------------
-- 4. A campaign with no recipient left to send (nobody queued or sending) is finished.
-- ---------------------------------------------------------------------------------------------
create function public.finish_campaigns()
returns integer language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  update public.campaigns c set status = 'sent', sent_at = now()
   where c.status in ('queued', 'sending') and c.html is not null
     and not exists (select 1 from public.campaign_recipients r where r.campaign_id = c.id and r.status in ('queued', 'sending'));
  get diagnostics n = row_count;
  return n;
end $$;

-- ---------------------------------------------------------------------------------------------
-- 5. Unsubscribe. Called with a recipient id that the server has already verified from a signed link (D-007).
--    The person is marked unsubscribed, the address goes on the suppression list (so no import can bring it back),
--    and every mail still waiting for this person in any campaign is skipped. Idempotent. Says nothing about
--    whether the id existed. Statuses bounced/complained are kept as they are.
-- ---------------------------------------------------------------------------------------------
create function public.unsubscribe_by_recipient(p_recipient uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare r record; s record;
begin
  select cr.subscriber_id as sid, cr.tenant_id as tid into r from public.campaign_recipients cr where cr.id = p_recipient;
  if not found or r.sid is null then return; end if;
  select sub.id, sub.status, sub.email_hash into s from public.subscribers sub where sub.id = r.sid and sub.tenant_id = r.tid for update;
  if not found then return; end if;

  if s.status in ('active', 'inactive') then
    update public.subscribers set status = 'unsubscribed' where id = s.id;
    insert into public.audit_log (tenant_id, user_id, action, target) values (r.tid, null, 'subscriber.unsubscribed', s.id::text);
  end if;
  insert into public.suppressions (tenant_id, email_hash, reason) values (r.tid, s.email_hash, 'unsubscribed') on conflict do nothing;
  update public.campaign_recipients set status = 'skipped', updated_at = now()
   where subscriber_id = s.id and tenant_id = r.tid and status = 'queued';
end $$;

revoke all on function public.worker_campaigns_to_freeze(integer), public.claim_recipients(integer),
  public.complete_recipient(uuid, text, text), public.finish_campaigns(), public.unsubscribe_by_recipient(uuid)
  from public, anon, authenticated;
grant execute on function public.worker_campaigns_to_freeze(integer), public.claim_recipients(integer),
  public.complete_recipient(uuid, text, text), public.finish_campaigns(), public.unsubscribe_by_recipient(uuid)
  to service_role;
