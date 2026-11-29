-- Keepalive-tabell för GitHub-workflowen .github/workflows/supabase-keepalive.yml
-- Innehåller INGEN persondata. Anon-nyckeln får bara läsa denna ena tabell.
-- Körs EN gång i Supabase > SQL Editor (valfritt att köra om; skriptet är idempotent).
-- Ligger medvetet utanför supabase/migrations (migrationsnummer är upptagna av öppna PR:er);
-- flytta till en riktig migration när det passar.

create table if not exists public.keepalive (
  id int primary key,
  note text not null default 'ping'
);
insert into public.keepalive (id) values (1) on conflict do nothing;

alter table public.keepalive enable row level security;

drop policy if exists keepalive_anon_read on public.keepalive;
create policy keepalive_anon_read on public.keepalive
  for select to anon using (true);

revoke all on public.keepalive from anon, authenticated;
grant select on public.keepalive to anon;
