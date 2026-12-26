begin;
insert into auth.oauth_clients values ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
insert into auth.oauth_authorizations values ('pending-request', '11111111-1111-4111-8111-111111111111', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'pending', now() + interval '5 minutes', null);
insert into auth.sessions values ('cccccccc-cccc-4ccc-8ccc-cccccccccccc', '11111111-1111-4111-8111-111111111111', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', now() - interval '1 minute', null);
set local role authenticated;
set local request.jwt.claim.sub = '22222222-2222-4222-8222-222222222222';
do $$ begin
  begin
    perform public.coltivare_mcp_choose_access('pending-request', true);
    raise exception 'Another user could approve the grant';
  exception when insufficient_privilege then null; end;
end $$;
set local request.jwt.claim.sub = '11111111-1111-4111-8111-111111111111';
select public.coltivare_mcp_choose_access('pending-request', true);
reset role;
update auth.oauth_authorizations set status = 'approved', approved_at = clock_timestamp();
-- Hosted GoTrue deletes the request when it exchanges the code for tokens.
delete from auth.oauth_authorizations where authorization_id = 'pending-request';
insert into auth.oauth_consents values ('11111111-1111-4111-8111-111111111111', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', clock_timestamp(), null);
insert into auth.sessions values ('dddddddd-dddd-4ddd-8ddd-dddddddddddd', '11111111-1111-4111-8111-111111111111', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', clock_timestamp(), null);
set local role coltivare_mcp_reader;
set local request.jwt.claims = '{"sub":"11111111-1111-4111-8111-111111111111","client_id":"bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb","session_id":"cccccccc-cccc-4ccc-8ccc-cccccccccccc"}';
do $$ begin
  if public.coltivare_mcp_access()->>'canWrite' <> 'false' then
    raise exception 'An old read-only session gained write access';
  end if;
  if has_function_privilege(current_user, 'public.coltivare_mcp_save(uuid,uuid,uuid,bigint,jsonb,jsonb)', 'EXECUTE') then
    raise exception 'OAuth role can bypass Edge validation';
  end if;
end $$;
set local request.jwt.claims = '{"sub":"11111111-1111-4111-8111-111111111111","client_id":"bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb","session_id":"dddddddd-dddd-4ddd-8ddd-dddddddddddd"}';
do $$ begin
  if public.coltivare_mcp_access()->>'canWrite' <> 'true' then raise exception 'Consent not recognized'; end if;
  if public.coltivare_mcp_read_workspace()->>'version' <> '1' then raise exception 'Read missing version'; end if;
end $$;
set local role service_role;
do $$ declare
  account uuid := '11111111-1111-4111-8111-111111111111';
  client uuid := 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  session uuid := 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
  records jsonb := '[{"id":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","kind":"workspace","workspaceId":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","revision":2}]';
begin
  if public.coltivare_mcp_save(account, client, session, 1, records, '[]') <> 2 then raise exception 'Save failed'; end if;
  begin
    perform public.coltivare_mcp_save(account, client, session, 1, records, '[]');
    raise exception 'Stale retry overwrote data';
  exception when sqlstate 'PT409' then null; end;
  begin
    perform public.coltivare_mcp_save('22222222-2222-4222-8222-222222222222', client, session, 0, records, '[]');
    raise exception 'Save accepted for another account';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
update auth.oauth_consents set revoked_at = clock_timestamp();
set local role service_role;
do $$ begin
  begin
    perform public.coltivare_mcp_save('11111111-1111-4111-8111-111111111111', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', 2, '[]', '[]');
    raise exception 'Revoked client could save';
  exception when insufficient_privilege then null; end;
end $$;
rollback;
select 'PASS: MCP write grant, CAS, direct bypass prevention, owner isolation and revocation';
