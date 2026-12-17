begin;
create or replace function public.kk_save_record(p_board text, p_id text, p_title text, p_group text, p_values jsonb, p_revision integer)
returns integer language plpgsql security definer set search_path = '' as $$
declare board public.kk_boards; next_revision integer;
begin
  if not knock_internal.is_employee() then raise insufficient_privilege; end if;
  select * into strict board from public.kk_boards where id = p_board;
  if p_id is null or length(p_id) not between 1 and 100 or p_title is null or length(trim(p_title)) not between 1 and 500
     or p_values is null or jsonb_typeof(p_values) <> 'object' or octet_length(p_values::text)>128000
     or p_revision is null or p_revision < 0 then raise exception 'Invalid record'; end if;
  if p_group is not null and not exists(select 1 from jsonb_array_elements(board.groups) g where g->>'id'=p_group)
    then raise exception 'Unknown group'; end if;
  if exists(select 1 from jsonb_object_keys(p_values) k where not exists(
    select 1 from jsonb_array_elements(board.columns) c where c->>'id'=k and c->>'type' in ('text','long_text','numbers')))
    then raise exception 'Unsupported field'; end if;
  if exists(select 1 from jsonb_each(p_values) v join jsonb_array_elements(board.columns) c on c->>'id'=v.key
    where jsonb_typeof(v.value) not in ('string','number','null') or
    (c->>'type'='numbers' and jsonb_typeof(v.value) not in ('number','null'))) then raise exception 'Invalid value'; end if;
  if p_revision = 0 then
    insert into public.kk_items(board_id,id,title,group_id,values) values(p_board,p_id,trim(p_title),p_group,p_values) returning revision into next_revision;
  else
    update public.kk_items set title=trim(p_title),group_id=p_group,values=values||p_values,revision=revision+1
    where board_id=p_board and id=p_id and revision=p_revision returning revision into next_revision;
    if not found then raise exception 'Record changed. Reload and try again.'; end if;
  end if;
  return next_revision;
end $$;
revoke all on function public.kk_save_record(text,text,text,text,jsonb,integer) from public,anon;
grant execute on function public.kk_save_record(text,text,text,text,jsonb,integer) to authenticated;
commit;
