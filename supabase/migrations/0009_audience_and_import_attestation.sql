-- Q3 answered by Allen 1 Dec 2026: option (c). Only active addresses with source 'form' or 'import' receive campaigns.
-- An import therefore needs a written attestation from the association (Carl) that the people gave the
-- addresses themselves. See DECISIONS D-033 and docs/INTYG-CARL.md.
--
-- 1. import_subscribers takes a mandatory attestation reference (e.g. 'INTYG-ALFA-2026-12-03') that is written
--    to the audit log with the import. The old two-argument function is dropped so it cannot be used to skip it.
-- 2. campaign_audience_count is replaced by campaign_audience, which returns both who WOULD receive and how
--    many active addresses are left out (added by hand), so the sender is never surprised by a low number.

drop function public.import_subscribers(uuid, jsonb);

create function public.import_subscribers(p_tenant uuid, p_rows jsonb, p_attestation text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_total int; v_valid int; v_supp int; v_new int;
begin
  perform private.assert_admin(p_tenant);
  if p_attestation is null or char_length(btrim(p_attestation)) not between 3 and 200 or p_attestation ~ '[\r\n]' then
    raise exception 'attestation_required' using errcode = '22023';
  end if;
  if jsonb_typeof(p_rows) is distinct from 'array' then raise exception 'rows_must_be_array' using errcode = '22023'; end if;
  v_total := jsonb_array_length(p_rows);
  if v_total > 5000 then raise exception 'too_many_rows' using errcode = '22023'; end if;

  drop table if exists pg_temp._imp;
  create temp table _imp on commit drop as
  select distinct on (h) email, first_name, h, tags from (
    select normalize(lower(btrim(r ->> 'email')), NFC) as email,
           nullif(regexp_replace(left(btrim(r ->> 'first_name'), 100), '[\r\n]+', ' ', 'g'), '') as first_name,
           r ->> 'hash' as h,
           case when jsonb_typeof(r -> 'tags') = 'array' then r -> 'tags' else '[]'::jsonb end as tags
      from jsonb_array_elements(p_rows) r
  ) x
  where email ~ '^[^@\s]+@[^@\s]+$' and char_length(email) <= 254 and h ~ '^[0-9a-f]{64}$'
  order by h;
  select count(*) into v_valid from pg_temp._imp;

  delete from pg_temp._imp i using public.suppressions s where s.tenant_id = p_tenant and s.email_hash = i.h;
  get diagnostics v_supp = row_count;

  with ins as (
    insert into public.subscribers (tenant_id, email, first_name, email_hash, source)
    select p_tenant, email, first_name, h, 'import' from pg_temp._imp
    on conflict do nothing returning 1
  ) select count(*) into v_new from ins;

  insert into public.tags (tenant_id, name)
  select distinct p_tenant, btrim(e.t) from pg_temp._imp i
    cross join lateral jsonb_array_elements_text(i.tags) with ordinality as e(t, ord)
   where e.ord <= 10 and char_length(btrim(e.t)) between 1 and 60
  on conflict do nothing;

  insert into public.subscriber_tags (tenant_id, subscriber_id, tag_id)
  select distinct p_tenant, s.id, tg.id from pg_temp._imp i
    cross join lateral jsonb_array_elements_text(i.tags) with ordinality as e(t, ord)
    join public.subscribers s on s.tenant_id = p_tenant and s.email_hash = i.h
    join public.tags tg on tg.tenant_id = p_tenant and tg.name = btrim(e.t)
   where e.ord <= 10
  on conflict do nothing;

  perform private.audit(p_tenant, 'subscribers.imported', format('inserted=%s suppressed=%s attestation=%s', v_new, v_supp, btrim(p_attestation)));
  return jsonb_build_object('received', v_total, 'unique_valid', v_valid, 'suppressed', v_supp,
                            'inserted', v_new, 'existing', v_valid - v_supp - v_new);
end $$;

revoke all on function public.import_subscribers(uuid, jsonb, text) from public, anon, authenticated;
grant execute on function public.import_subscribers(uuid, jsonb, text) to authenticated, service_role;

drop function public.campaign_audience_count(uuid);

-- THE ONE PLACE where "who may receive a campaign" is decided (Q3 = c). M4 must use the same condition.
-- Staff only (board_viewer must not learn the size of the list, D-024) and the sender terms must be accepted.
create function public.campaign_audience(p_tenant uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.assert_staff(p_tenant);
  perform private.assert_terms(p_tenant);
  return jsonb_build_object(
    'eligible', (select count(*) from public.subscribers s
                  where s.tenant_id = p_tenant and s.status = 'active' and s.source in ('form', 'import')),
    'active_left_out', (select count(*) from public.subscribers s
                         where s.tenant_id = p_tenant and s.status = 'active' and s.source not in ('form', 'import')));
end $$;

revoke all on function public.campaign_audience(uuid) from public, anon, authenticated;
grant execute on function public.campaign_audience(uuid) to authenticated, service_role;
