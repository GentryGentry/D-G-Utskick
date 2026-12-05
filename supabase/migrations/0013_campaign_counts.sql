-- Milestone 4, part 4 (screens): how many recipients of a campaign are in each status, for the history pages.
-- Returns numbers only, never an address and never a person. Readable by every member of the association,
-- board_viewer included (F1: the board may see how a campaign went, D-024 only hides the address LIST).
-- One row per (campaign, status). The page adds them up and compares with campaigns.recipient_count, so the
-- figures always add up to Y (Q2).
create function public.campaign_recipient_counts(p_tenant uuid, p_campaign uuid default null)
returns table (campaign_id uuid, status text, n integer)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.is_member(p_tenant) then raise exception 'forbidden' using errcode = '42501'; end if;
  return query
    select r.campaign_id, r.status::text, count(*)::integer
      from public.campaign_recipients r
     where r.tenant_id = p_tenant and (p_campaign is null or r.campaign_id = p_campaign)
     group by r.campaign_id, r.status;
end $$;

revoke all on function public.campaign_recipient_counts(uuid, uuid) from public, anon, authenticated;
grant execute on function public.campaign_recipient_counts(uuid, uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------------------------
-- Fix to claim_recipients (from 0012): recipients that are skipped (unsubscribed or suppressed since queueing)
-- used to count against the batch size. A batch made only of skipped rows therefore handed out nothing while
-- eligible rows were still waiting behind them. Now skipped rows do not count: the function keeps looking until it
-- has handed out p_limit rows or nothing is left (at most 1000 rows looked at per call).
-- Everything else is unchanged: at most once, SKIP LOCKED, frozen content only, queued/sending campaigns only.
-- ---------------------------------------------------------------------------------------------
create or replace function public.claim_recipients(p_limit integer default 20)
returns table (
  recipient_id uuid, campaign_id uuid, tenant_id uuid, email text, first_name text,
  subject text, html text, text_body text,
  sender_name text, reply_to text, footer_text text, association_name text)
language plpgsql security definer set search_path = '' as $$
declare
  r record;
  s record;
  v_limit integer := least(greatest(coalesce(p_limit, 20), 1), 100);
  v_claimed integer := 0;
  v_checked integer := 0;
begin
  update public.campaign_recipients set status = 'unknown', updated_at = now()
   where status = 'sending' and claimed_at < now() - interval '10 minutes';

  loop
    exit when v_claimed >= v_limit or v_checked >= 1000;

    select cr.id as rid, cr.campaign_id as cid, cr.tenant_id as tid, cr.subscriber_id as sid into r
      from public.campaign_recipients cr
      join public.campaigns c on c.id = cr.campaign_id and c.tenant_id = cr.tenant_id
     where cr.status = 'queued' and c.status in ('queued', 'sending') and c.html is not null and c.text_body is not null
     order by cr.updated_at, cr.id
     limit 1
       for update of cr skip locked
       for share of c skip locked;
    exit when not found;
    v_checked := v_checked + 1;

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
    v_claimed := v_claimed + 1;

    return query
      select r.rid, r.cid, r.tid, s.email, s.first_name,
             c.subject, c.html, c.text_body, t.sender_name, t.reply_to, t.footer_text, t.name
        from public.campaigns c join public.tenants t on t.id = c.tenant_id
       where c.id = r.cid;
  end loop;
end $$;

revoke all on function public.claim_recipients(integer) from public, anon, authenticated;
grant execute on function public.claim_recipients(integer) to service_role;
