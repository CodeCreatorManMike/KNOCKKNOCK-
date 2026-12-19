begin;
create or replace function public.kk_save_column(p_board text,p_column text,p_title text,p_type text)
returns text language plpgsql security definer set search_path='' as $$
declare fields jsonb; column_id text; label text := trim(p_title);
begin
  if not knock_internal.is_employee() then raise insufficient_privilege; end if;
  if label is null or length(label) not between 1 and 80 then raise exception 'Invalid column title'; end if;
  select b.columns into strict fields from public.kk_boards b where b.id=p_board for update;
  if p_column is null then
    if p_type is null or p_type not in ('text','long_text','numbers','date','email','phone','link','status','dropdown','checkbox') or jsonb_array_length(fields)>=100
      then raise exception 'Invalid column type or limit reached'; end if;
    column_id := 'kk_'||replace(gen_random_uuid()::text,'-','');
    fields := fields || jsonb_build_array(jsonb_build_object('id',column_id,'title',label,'type',p_type));
  else
    column_id := p_column;
    if not exists(select 1 from jsonb_array_elements(fields) c where c->>'id'=column_id) then raise exception 'Column unavailable'; end if;
    select jsonb_agg(case when c->>'id'=column_id then c||jsonb_build_object('title',label) else c end order by ordinal)
      into fields from jsonb_array_elements(fields) with ordinality a(c,ordinal);
  end if;
  update public.kk_boards set columns=fields where id=p_board;
  return column_id;
end $$;
revoke all on function public.kk_save_column(text,text,text,text) from public,anon;
grant execute on function public.kk_save_column(text,text,text,text) to authenticated;

create or replace function public.kk_save_record(p_board text,p_id text,p_title text,p_group text,p_values jsonb,p_revision integer)
returns integer language plpgsql security definer set search_path='' as $$
declare board public.kk_boards; next_revision integer;
begin
  if not knock_internal.is_employee() then raise insufficient_privilege; end if;
  select * into strict board from public.kk_boards where id=p_board;
  if p_id is null or length(p_id) not between 1 and 100 or p_title is null or length(trim(p_title)) not between 1 and 500
     or p_values is null or jsonb_typeof(p_values)<>'object' or octet_length(p_values::text)>128000 or p_revision is null or p_revision<0
     then raise exception 'Invalid record'; end if;
  if p_group is not null and not exists(select 1 from jsonb_array_elements(board.groups) g where g->>'id'=p_group)
     then raise exception 'Unknown group'; end if;
  if exists(
    select 1 from jsonb_each(p_values) v
    left join jsonb_array_elements(board.columns) c on c->>'id'=v.key
    where c is null or c->>'type' not in ('text','long_text','numbers','date','email','phone','link','status','dropdown','checkbox')
       or v.key in ('text_mm9qf8x1','text_mm9zash6')
       or (jsonb_typeof(v.value)<>'null' and case c->>'type'
        when 'numbers' then jsonb_typeof(v.value)<>'number'
        when 'checkbox' then jsonb_typeof(v.value)<>'boolean'
        when 'date' then jsonb_typeof(v.value)<>'string' or not pg_input_is_valid(v.value#>>'{}','date') or (v.value#>>'{}') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
        when 'email' then jsonb_typeof(v.value)<>'string' or (v.value#>>'{}') !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
        when 'link' then jsonb_typeof(v.value)<>'string' or (v.value#>>'{}') !~ '^https?://[^[:space:]]+$'
        else jsonb_typeof(v.value)<>'string' end)
  ) then raise exception 'Invalid or unsupported field'; end if;
  if p_revision=0 then
    insert into public.kk_items(board_id,id,title,group_id,values) values(p_board,p_id,trim(p_title),p_group,p_values) returning revision into next_revision;
  else
    update public.kk_items set title=trim(p_title),group_id=p_group,values=values||p_values,revision=revision+1
      where board_id=p_board and id=p_id and revision=p_revision returning revision into next_revision;
    if not found then raise exception using errcode='40001', message='Record changed. Reload and try again.'; end if;
  end if;
  return next_revision;
end $$;
revoke all on function public.kk_save_record(text,text,text,text,jsonb,integer) from public,anon;
grant execute on function public.kk_save_record(text,text,text,text,jsonb,integer) to authenticated;
commit;
