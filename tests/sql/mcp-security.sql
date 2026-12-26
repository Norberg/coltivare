begin;

set local role anon;
do $$ begin
  begin
    perform public.coltivare_mcp_read_workspace();
    raise exception 'FAIL: anonymous MCP read allowed';
  exception when insufficient_privilege then null; end;
end $$;

set local role authenticated;
set local request.jwt.claim.sub = '11111111-1111-4111-8111-111111111111';
select public.coltivare_read_workspace();
select public.coltivare_save_workspace(0,
  '[{"id":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","kind":"workspace","workspaceId":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","revision":1},
    {"id":"bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb","kind":"garden","workspaceId":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","revision":1}]',
  '[{"id":"bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb","undo":[],"redo":[]}]');
do $$ declare snapshot jsonb := public.coltivare_mcp_read_workspace(); begin
  if jsonb_array_length(snapshot->'records') <> 2
    or jsonb_array_length(snapshot->'histories') <> 1 then
    raise exception 'FAIL: MCP backup omitted records or history';
  end if;
end $$;

set local request.jwt.claim.sub = '22222222-2222-4222-8222-222222222222';
do $$ declare snapshot jsonb := public.coltivare_mcp_read_workspace(); begin
  if snapshot is distinct from '{"records":[],"histories":[]}'::jsonb then
    raise exception 'FAIL: MCP read leaked another account';
  end if;
  if exists (select 1 from public.coltivare_workspaces) then
    raise exception 'FAIL: MCP read provisioned a workspace';
  end if;
end $$;

rollback;
select 'PASS: MCP owner isolation, complete read, no provisioning and anonymous denial';
