begin;

-- OAuth clients get a role independent of authenticated: app RPC privileges
-- (including the SECURITY DEFINER writer) do not carry over to this role.
create role coltivare_mcp_reader nologin noinherit;
grant coltivare_mcp_reader to authenticator;
grant usage on schema public, auth to coltivare_mcp_reader;
grant execute on function auth.uid() to coltivare_mcp_reader;
grant select on public.coltivare_records, public.coltivare_histories to coltivare_mcp_reader;
create policy coltivare_mcp_read_records on public.coltivare_records
  for select to coltivare_mcp_reader using (owner_id = (select auth.uid()));
create policy coltivare_mcp_read_histories on public.coltivare_histories
  for select to coltivare_mcp_reader using (owner_id = (select auth.uid()));
revoke execute on function public.coltivare_mcp_read_workspace() from authenticated;
grant execute on function public.coltivare_mcp_read_workspace() to coltivare_mcp_reader;

-- Defense in depth if the hook is disabled: even a default OAuth token must
-- not be able to reach the browser app's write-capable functions.
do $migration$
declare
  target regprocedure;
  definition text;
  marker text := 'if account is null then';
  guard text := 'if (auth.jwt()->>''client_id'') is not null then raise exception ''OAuth clients cannot use app RPCs'' using errcode = ''42501''; end if;';
begin
  foreach target in array array[
    'public.coltivare_read_workspace()'::regprocedure,
    'public.coltivare_save_workspace(bigint,jsonb,jsonb)'::regprocedure
  ] loop
    definition := pg_get_functiondef(target);
    if strpos(definition, marker) = 0 then
      raise exception 'Unexpected Coltivare app RPC definition: %', target;
    end if;
    execute replace(definition, marker, guard || E'\n  ' || marker);
  end loop;
end;
$migration$;

-- Register this function as the Custom Access Token hook BEFORE enabling OAuth.
-- The issuer supplies client_id on both the code exchange and token refresh;
-- ordinary app sessions keep their claims and privileges unchanged.
create function public.coltivare_mcp_access_token(event jsonb) returns jsonb
language plpgsql stable security invoker set search_path = '' as $$
declare
  claims jsonb := event->'claims';
  issuer text := claims->>'iss';
begin
  if nullif(claims->>'client_id', '') is not null then
    if issuer is null or right(issuer, 8) <> '/auth/v1' then
      raise exception 'Unexpected Supabase Auth issuer';
    end if;
    claims := claims || jsonb_build_object(
      'role', 'coltivare_mcp_reader',
      'aud', left(issuer, -8) || '/functions/v1/mcp'
    );
    return jsonb_set(event, '{claims}', claims);
  end if;
  if event->>'authentication_method' = 'oauth_provider/authorization_code' then
    raise exception 'OAuth client ID is required';
  end if;
  return event;
end;
$$;
revoke all on function public.coltivare_mcp_access_token(jsonb)
  from public, anon, authenticated, coltivare_mcp_reader;
grant usage on schema public to supabase_auth_admin;
grant execute on function public.coltivare_mcp_access_token(jsonb) to supabase_auth_admin;

notify pgrst, 'reload schema';
commit;
