begin;
-- Provision the site_board_export login with a separate SCRAM credential.
grant usage on schema knock_internal to site_board_export;
insert into public.kk_boards(id,title,groups,columns) values ('crew-payouts','Promoter payouts',
 '[{"id":"pending","title":"Awaiting payment"},{"id":"paid","title":"Paid"}]',
 '[{"id":"name","title":"Promoter","type":"name"},{"id":"reference","title":"Payout reference","type":"text"},{"id":"amount","title":"Amount (£)","type":"numbers"},{"id":"requested","title":"Requested (UTC)","type":"date"},{"id":"status","title":"Ledger status","type":"status"}]')
on conflict(id) do nothing;
insert into public.kk_boards (id,title,groups,columns) values ('promoter-support','Promoter support',
 '[{"id":"open","title":"Open"},{"id":"resolved","title":"Resolved"}]',
 '[{"id":"name","title":"Topic","type":"name"},{"id":"email","title":"Reply email","type":"email"},{"id":"message","title":"Message","type":"long_text"},{"id":"received","title":"Received (UTC)","type":"date"},{"id":"reference","title":"Reference","type":"text"}]')
on conflict(id) do nothing;
create or replace function knock_internal.site_export(action text, payload jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 b text := payload->>'board';
 i text := payload->>'id';
 g text := payload->>'group';
 v jsonb := payload->'values';
 source_col text;
 existing text;
begin
 if action='contacts' and (b='5110041305' or (b='5109322864' and g='group_mm9qw5as')) then
   return (select coalesce(jsonb_agg(to_jsonb(r) order by r.id),'[]') from
    (select id,title,values from public.kk_items where board_id=b and (g is null or group_id=g) and id>coalesce(payload->>'after','') order by id limit 51) r);
 end if;
 if action='submission' and ((b='5110041305' and g='topics') or
    (b='5109322864' and g in ('group_mm9qw5as','group_mm9qgc03','group_mm9qt991','topics'))) and i ~ '^[0-9]+$' then
   source_col := 'text_mm9qf8x1';
   if b='5110041305' then select c->>'id' into strict source_col from public.kk_boards p cross join lateral jsonb_array_elements(p.columns) c where p.id=b and c->>'title'='Submission ID'; end if;
   select id into existing from public.kk_items where board_id=b and (id=payload->>'legacy' or values->>source_col=i or values->source_col->>'text'=i) order by id limit 1;
   if existing is not null then return to_jsonb(existing); end if;
   insert into public.kk_items(board_id,id,group_id,title,values) values (b,'site-'||i,g,payload->>'title',v) on conflict(board_id,id) do nothing;
   return to_jsonb('site-'||i);
 end if;
 if action='payout' and b='crew-payouts' and g in ('pending','paid') then
   insert into public.kk_items as item(board_id,id,group_id,title,values) values (b,i,g,payload->>'title',v)
   on conflict(board_id,id) do update set group_id=excluded.group_id,values=item.values||excluded.values,revision=item.revision+1
   where item.values->>'status' is distinct from 'paid' and item.values is distinct from excluded.values;
   return to_jsonb(i);
 end if;
 if action='support' and b='promoter-support' and g in ('open','resolved') and i ~ '^[0-9a-f-]{36}$' then
   insert into public.kk_items as item(board_id,id,group_id,title,values) values(b,i,g,payload->>'title',v)
   on conflict(board_id,id) do update set group_id=excluded.group_id,revision=item.revision+1
   where item.group_id='open' and excluded.group_id='resolved';
   return to_jsonb(i);
 end if;
 raise exception 'Invalid export';
end $$;
revoke all on function knock_internal.site_export(text,jsonb) from public,anon,authenticated;
grant execute on function knock_internal.site_export(text,jsonb) to site_board_export;
commit;
