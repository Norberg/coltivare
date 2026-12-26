begin;

create schema if not exists coltivare_private;
revoke all on schema coltivare_private from public, anon, authenticated, coltivare_mcp_reader;
create table coltivare_private.mcp_write_grants (
  owner_id uuid not null references auth.users(id) on delete cascade,
  client_id uuid not null references auth.oauth_clients(id) on delete cascade,
  request_id text not null,
  allowed_at timestamptz not null,
  primary key (owner_id, client_id)
);

-- Called by the first-party consent screen, never by an OAuth token. The
-- authorization ID is bound to this user and client by GoTrue before consent.
create function public.coltivare_mcp_choose_access(request_id text, allow_write boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare
  account uuid := auth.uid();
  client uuid;
begin
  if account is null or auth.jwt()->>'client_id' is not null or allow_write is null then
    raise exception 'App sign-in required' using errcode = '42501';
  end if;
  select client_id into client from auth.oauth_authorizations
    where authorization_id = request_id and user_id = account
      and status = 'pending' and expires_at > now()
    for update;
  if client is null then
    raise exception 'Invalid authorization request' using errcode = '42501';
  end if;
  if allow_write then
    insert into coltivare_private.mcp_write_grants values (account, client, request_id, clock_timestamp())
      on conflict (owner_id, client_id) do update set request_id = excluded.request_id, allowed_at = excluded.allowed_at;
  else
    delete from coltivare_private.mcp_write_grants where owner_id = account and client_id = client;
  end if;
end;
$$;
revoke all on function public.coltivare_mcp_choose_access(text, boolean) from public, anon, coltivare_mcp_reader;
grant execute on function public.coltivare_mcp_choose_access(text, boolean) to authenticated;

create function coltivare_private.mcp_can_write(account uuid, client uuid, session uuid)
returns boolean language sql stable set search_path = '' as $$
  select exists (
    select 1 from coltivare_private.mcp_write_grants g
    join auth.oauth_authorizations a on a.authorization_id = g.request_id
      and a.user_id = g.owner_id and a.client_id = g.client_id
    join auth.oauth_consents c on c.user_id = g.owner_id and c.client_id = g.client_id
    join auth.sessions s on s.user_id = g.owner_id and s.oauth_client_id = g.client_id
    where g.owner_id = account and g.client_id = client and s.id = session
      and a.status = 'approved' and a.approved_at >= g.allowed_at
      and c.revoked_at is null and c.granted_at >= a.approved_at
      and s.created_at >= c.granted_at and (s.not_after is null or s.not_after > now())
  );
$$;
revoke all on function coltivare_private.mcp_can_write(uuid, uuid, uuid) from public;

create function public.coltivare_mcp_access() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('canWrite', coltivare_private.mcp_can_write(
    (claims->>'sub')::uuid, (claims->>'client_id')::uuid, (claims->>'session_id')::uuid
  ), 'version', coalesce((select version from public.coltivare_workspaces
    where owner_id = (claims->>'sub')::uuid), 0))
  from (select nullif(current_setting('request.jwt.claims', true), '')::jsonb as claims) jwt;
$$;
revoke all on function public.coltivare_mcp_access() from public, anon, authenticated;
grant execute on function public.coltivare_mcp_access() to coltivare_mcp_reader;

-- Keep a single CAS persistence implementation shared by both clients. Move
-- the tested body to a private function; both public wrappers enforce access.
do $migration$
declare
  definition text := pg_get_functiondef('public.coltivare_save_workspace(bigint,jsonb,jsonb)'::regprocedure);
  signature text := 'public.coltivare_save_workspace(expected_version bigint, next_records jsonb, next_histories jsonb)';
  guard text := 'if (auth.jwt()->>''client_id'') is not null then raise exception ''OAuth clients cannot use app RPCs'' using errcode = ''42501''; end if;';
  owner_declaration text := 'account uuid := auth.uid();';
begin
  if strpos(definition, signature) = 0 or strpos(definition, guard) = 0 or strpos(definition, owner_declaration) = 0 then
    raise exception 'Unexpected Coltivare save function definition';
  end if;
  execute replace(replace(replace(definition, signature,
    'coltivare_private.save_workspace(account uuid, expected_version bigint, next_records jsonb, next_histories jsonb)'),
    owner_declaration, ''), guard, '');
end;
$migration$;
revoke all on function coltivare_private.save_workspace(uuid, bigint, jsonb, jsonb) from public;

create or replace function public.coltivare_save_workspace(expected_version bigint, next_records jsonb, next_histories jsonb)
returns bigint language plpgsql security definer set search_path = '' as $$
begin
  if auth.jwt()->>'client_id' is not null then
    raise exception 'OAuth clients cannot use app RPCs' using errcode = '42501';
  end if;
  return coltivare_private.save_workspace(auth.uid(), expected_version, next_records, next_histories);
end;
$$;

-- Only the Edge Function submits validated snapshots. OAuth credentials cannot
-- use this endpoint directly. Lock the grant/consent/session for the save.
create function public.coltivare_mcp_save(account uuid, client uuid, session uuid, expected_version bigint, next_records jsonb, next_histories jsonb)
returns bigint language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from coltivare_private.mcp_write_grants g
    join auth.oauth_consents c on c.user_id = g.owner_id and c.client_id = g.client_id
    join auth.sessions s on s.user_id = g.owner_id and s.oauth_client_id = g.client_id
    where g.owner_id = account and g.client_id = client and s.id = session
    for share of g, c, s;
  if not coltivare_private.mcp_can_write(account, client, session) then
    raise exception 'MCP write consent required' using errcode = '42501';
  end if;
  insert into public.coltivare_workspaces (owner_id) values (account) on conflict do nothing;
  return coltivare_private.save_workspace(account, expected_version, next_records, next_histories);
end;
$$;
revoke all on function public.coltivare_mcp_save(uuid, uuid, uuid, bigint, jsonb, jsonb) from public, anon, authenticated, coltivare_mcp_reader;
grant execute on function public.coltivare_mcp_save(uuid, uuid, uuid, bigint, jsonb, jsonb) to service_role;

create or replace function public.coltivare_mcp_read_workspace() returns jsonb
language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object(
    'version', (public.coltivare_mcp_access()->>'version')::bigint,
    'records', coalesce((select jsonb_agg(payload order by id) from public.coltivare_records), '[]'::jsonb),
    'histories', coalesce((select jsonb_agg(payload order by garden_id) from public.coltivare_histories), '[]'::jsonb)
  );
$$;

notify pgrst, 'reload schema';
commit;
