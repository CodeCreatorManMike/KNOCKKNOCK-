begin;
create schema if not exists knock_internal;
revoke all on schema knock_internal from public, anon;
create table if not exists knock_internal.employees (
  user_id uuid primary key references auth.users(id) on delete cascade
);
alter table knock_internal.employees enable row level security;
create or replace function knock_internal.is_employee() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists(select 1 from knock_internal.employees where user_id = (select auth.uid()))
$$;
revoke all on function knock_internal.is_employee() from public, anon;
grant usage on schema knock_internal to authenticated;
grant execute on function knock_internal.is_employee() to authenticated;
create table if not exists public.kk_boards (
  id text primary key, title text not null, columns jsonb not null, groups jsonb not null
);
create table if not exists public.kk_items (
  board_id text not null references public.kk_boards(id), id text not null,
  title text not null, group_id text, parent_id text, values jsonb not null default '{}',
  revision integer not null default 1, primary key(board_id,id)
);
alter table public.kk_boards enable row level security;
alter table public.kk_items enable row level security;
revoke all on public.kk_boards, public.kk_items from public, anon, authenticated;
grant select on public.kk_boards, public.kk_items to authenticated;
grant select,insert,update on public.kk_boards,public.kk_items to service_role;
drop policy if exists staff_read on public.kk_boards;
create policy staff_read on public.kk_boards for select to authenticated using ((select knock_internal.is_employee()));
drop policy if exists staff_read on public.kk_items;
create policy staff_read on public.kk_items for select to authenticated using ((select knock_internal.is_employee()));
commit;
