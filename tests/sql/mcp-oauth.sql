begin;

set local role supabase_auth_admin;
do $$ declare
  event jsonb := '{"claims":{"iss":"https://example.supabase.co/auth/v1","role":"authenticated","aud":"authenticated"},"authentication_method":"token_refresh"}';
  scoped jsonb;
begin
  if public.coltivare_mcp_access_token(event) is distinct from event then
    raise exception 'App sessions must keep their original privileges';
  end if;
  scoped := public.coltivare_mcp_access_token(jsonb_set(event, '{claims,client_id}', '"test-client"'));
  if scoped->'claims'->>'role' is distinct from 'coltivare_mcp_reader'
    or scoped->'claims'->>'aud' is distinct from 'https://example.supabase.co/functions/v1/mcp' then
    raise exception 'OAuth refresh did not preserve MCP-only scope';
  end if;
end $$;

-- Match hosted Postgres, where a custom role may not get auth schema USAGE.
reset role;
revoke usage on schema auth from coltivare_mcp_reader;
set local role coltivare_mcp_reader;
set local request.jwt.claims = '{"sub":"11111111-1111-4111-8111-111111111111"}';
do $$ begin
  if jsonb_array_length(public.coltivare_mcp_read_workspace()->'records') <> 1 then
    raise exception 'OAuth client cannot read its own workspace';
  end if;
  begin
    perform public.coltivare_save_workspace(1, '[]', '[]');
    raise exception 'OAuth role can call save RPC';
  exception when insufficient_privilege then null; end;
  begin
    perform public.coltivare_read_workspace();
    raise exception 'OAuth role can call provisioning RPC';
  exception when insufficient_privilege then null; end;
  begin
    delete from public.coltivare_records;
    raise exception 'OAuth role can delete data';
  exception when insufficient_privilege then null; end;
end $$;
set local request.jwt.claims = '{"sub":"22222222-2222-4222-8222-222222222222"}';
do $$ begin
  if jsonb_array_length(public.coltivare_mcp_read_workspace()->'records') <> 0 then
    raise exception 'OAuth role sees another account workspace';
  end if;
end $$;

set local role authenticated;
set local request.jwt.claim.sub = '11111111-1111-4111-8111-111111111111';
set local request.jwt.claims = '{"client_id":"misconfigured-oauth"}';
do $$ begin
  begin
    perform public.coltivare_save_workspace(1, '[]', '[]');
    raise exception 'OAuth token bypassed app write guard';
  exception when insufficient_privilege then null; end;
end $$;

rollback;
select 'PASS: OAuth audience, ordinary-session compatibility, read-only role and owner isolation';
