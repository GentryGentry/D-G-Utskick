-- Milestone 3 (write and preview a campaign). Nothing here sends anything.
--
-- 1. Writing a draft requires the sender terms (D-031) in the database too, not only in the app.
-- 2. Users can no longer write campaigns.html / campaigns.text_body. Those columns are the text that
--    will one day be sent, so they must come from our own renderer at the moment of approval (M4),
--    never from whatever a logged-in user pushed through the API. A draft stores only its source text
--    in body_json; the preview is always rendered from that source on the server (D-032).
-- 3. A size limit on the draft source, so a draft cannot be used as free storage.
-- 4. A function that counts who a campaign would reach. The only place where "who may receive" (Q3) is
--    decided, so that answering Q3 changes one line.

-- ---------------------------------------------------------------------------------------------
-- 1. Drafts need accepted terms (dg_admin is exempt inside terms_ok). Delete stays as it was:
--    removing a draft reduces nothing and needs no acceptance.
-- ---------------------------------------------------------------------------------------------
drop policy campaigns_insert on public.campaigns;
drop policy campaigns_update on public.campaigns;
create policy campaigns_insert on public.campaigns for insert to authenticated
  with check (private.is_staff(tenant_id) and private.terms_ok(tenant_id) and created_by = auth.uid());
create policy campaigns_update on public.campaigns for update to authenticated
  using (private.is_staff(tenant_id) and private.terms_ok(tenant_id) and status = 'draft')
  with check (private.is_staff(tenant_id) and private.terms_ok(tenant_id) and status = 'draft');

-- ---------------------------------------------------------------------------------------------
-- 2. html and text_body are not writable by users any more.
-- ---------------------------------------------------------------------------------------------
revoke insert (html, text_body), update (html, text_body) on public.campaigns from authenticated;

-- ---------------------------------------------------------------------------------------------
-- 3. The draft source is an object with at most 20 000 characters of text.
-- ---------------------------------------------------------------------------------------------
alter table public.campaigns
  add constraint campaigns_body_json_shape check (
    jsonb_typeof(body_json) = 'object'
    and char_length(coalesce(body_json ->> 'source', '')) <= 20000
    and pg_column_size(body_json) <= 60000);

-- ---------------------------------------------------------------------------------------------
-- 4. How many addresses would a campaign reach right now?
--    ASSUMPTION for open question Q3 (see DECISIONS D-032): only addresses with status 'active'.
--    Opted-out, bounced, complaint and deactivated addresses are never counted. Whether imported or
--    manually added addresses should count too is Q3, and is decided by the WHERE clause below.
--    Staff only: board_viewer must not learn the size of the list (D-024).
-- ---------------------------------------------------------------------------------------------
create function public.campaign_audience_count(p_tenant uuid)
returns integer language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.assert_staff(p_tenant);
  perform private.assert_terms(p_tenant);
  return (select count(*)::integer from public.subscribers s
           where s.tenant_id = p_tenant and s.status = 'active');
end $$;

revoke all on function public.campaign_audience_count(uuid) from public, anon, authenticated;
grant execute on function public.campaign_audience_count(uuid) to authenticated, service_role;
