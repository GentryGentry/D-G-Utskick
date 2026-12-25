-- Security audit 25 Dec 2026 (docs: security/automatisk-granskning-2026-12-25.md).
-- 1. The second factor (aal2, D-011) is now enforced in the database for staff and admin, not only in the Next.js layer.
--    private.is_staff and private.assert_admin are the base of every policy and write function for the address list.
--    private.is_member is left alone: board_viewer reads history and the login flow reads memberships before MFA is done.
-- 2. Changing an address on a row resets it to source 'manual' (not mailed) because the hash is computed by the app
--    and the database cannot tie it to the address. Until the hash is computed in the database (M6).
-- 3. set_subscriber_active(true) needs accepted terms like add and update.
-- 4. erase_person also removes subscription_requests, and escapes LIKE wildcards.
-- 5. private.audit and the assert helpers are no longer executable by the API roles (definer functions run as owner).

create or replace function private.is_staff(t uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.is_aal2() and exists (select 1 from public.memberships m
                 where m.tenant_id = t and m.user_id = auth.uid() and m.role in ('sender', 'dg_admin'))
$$;

create or replace function private.assert_admin(t uuid) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if not (private.is_aal2() and private.has_role(t, 'dg_admin')) then raise exception 'forbidden' using errcode = '42501'; end if;
end $$;

create or replace function public.update_subscriber(p_id uuid, p_first_name text, p_email text, p_email_hash text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_t uuid; v_status public.subscriber_status; v_old_hash text; v_old_email text;
  v_email text := normalize(lower(btrim(p_email)), NFC);
begin
  select tenant_id, status, email_hash, email into v_t, v_status, v_old_hash, v_old_email from public.subscribers where id = p_id;
  if v_t is null then raise exception 'forbidden' using errcode = '42501'; end if;
  perform private.assert_staff(v_t);
  perform private.assert_terms(v_t);
  if p_email_hash !~ '^[0-9a-f]{64}$' then raise exception 'bad_hash' using errcode = '22023'; end if;
  if v_email !~ '^[^@\s]+@[^@\s]+$' or char_length(v_email) > 254 then raise exception 'invalid_email' using errcode = '22023'; end if;
  if p_email_hash <> v_old_hash or v_email <> v_old_email then
    if v_status not in ('active', 'inactive') then raise exception 'status_locked' using errcode = 'P0001'; end if;
    if exists (select 1 from public.suppressions where tenant_id = v_t and email_hash = p_email_hash) then
      raise exception 'suppressed' using errcode = 'P0001';
    end if;
  end if;
  begin
    update public.subscribers
       set email = v_email, email_hash = p_email_hash,
           first_name = nullif(regexp_replace(left(btrim(p_first_name), 100), '[\r\n]+', ' ', 'g'), ''),
           -- A different address no longer carries the consent of the old one.
           source = case when v_email <> v_old_email then 'manual' else source end,
           confirmed_at = case when v_email <> v_old_email then null else confirmed_at end
     where id = p_id;
  exception when unique_violation then
    raise exception 'duplicate' using errcode = 'P0001';
  end;
  perform private.audit(v_t, 'subscriber.updated', p_id::text);
end $$;

create or replace function public.set_subscriber_active(p_id uuid, p_active boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare v_t uuid; v_status public.subscriber_status;
begin
  select tenant_id, status into v_t, v_status from public.subscribers where id = p_id;
  if v_t is null then raise exception 'forbidden' using errcode = '42501'; end if;
  perform private.assert_staff(v_t);
  if p_active then perform private.assert_terms(v_t); end if;
  if v_status not in ('active', 'inactive') then raise exception 'status_locked' using errcode = 'P0001'; end if;
  update public.subscribers set status = case when p_active then 'active'::public.subscriber_status else 'inactive'::public.subscriber_status end where id = p_id;
  perform private.audit(v_t, case when p_active then 'subscriber.activated' else 'subscriber.deactivated' end, p_id::text);
end $$;

create or replace function public.erase_person(p_tenant uuid, p_email text, p_email_hash text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_email text := normalize(lower(btrim(p_email)), NFC);
  n_sub int; n_sup int; n_ev int; n_req int;
begin
  perform private.assert_admin(p_tenant);
  if p_email_hash !~ '^[0-9a-f]{64}$' then raise exception 'bad_hash' using errcode = '22023'; end if;
  delete from public.subscribers where tenant_id = p_tenant and (email = v_email or email_hash = p_email_hash);
  get diagnostics n_sub = row_count;
  delete from public.suppressions where tenant_id = p_tenant and email_hash = p_email_hash;
  get diagnostics n_sup = row_count;
  delete from public.subscription_requests where tenant_id = p_tenant and lower(email) = v_email;
  get diagnostics n_req = row_count;
  delete from public.provider_events where tenant_id = p_tenant
    and raw_payload::text ilike '%' || replace(replace(replace(v_email, '\', '\\'), '%', '\%'), '_', '\_') || '%' escape '\';
  get diagnostics n_ev = row_count;
  perform private.audit(p_tenant, 'person.erased', null);  -- deliberately no identifier
  return jsonb_build_object('subscribers', n_sub, 'suppressions', n_sup, 'requests', n_req, 'events', n_ev);
end $$;

revoke execute on function private.audit(uuid, text, text), private.assert_admin(uuid) from authenticated;

-- Pause and cancel only reduce sending, so they stay possible with a password-only session (emergency stop, D-035).
-- Resume still requires aal2 and terms inside the function.
create function private.assert_staff_password(t uuid) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.memberships m
                  where m.tenant_id = t and m.user_id = auth.uid() and m.role in ('sender', 'dg_admin'))
  then raise exception 'forbidden' using errcode = '42501'; end if;
end $$;
revoke all on function private.assert_staff_password(uuid) from public, anon, authenticated;

create or replace function public.set_campaign_state(p_campaign uuid, p_action text)
returns text language plpgsql security definer set search_path = '' as $$
declare c public.campaigns%rowtype;
begin
  select * into c from public.campaigns where id = p_campaign for update;
  if not found then raise exception 'forbidden' using errcode = '42501'; end if;
  perform private.assert_staff_password(c.tenant_id);  -- pause and cancel work without 2FA on purpose (emergency stop); resume checks aal2 below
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
