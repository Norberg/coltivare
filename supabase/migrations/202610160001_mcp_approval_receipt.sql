begin;

-- GoTrue removes the authorization request after the code exchange. Keep the
-- approval timestamp on the matching first-party write choice before that.
alter table coltivare_private.mcp_write_grants add column approved_at timestamptz;

create function coltivare_private.record_mcp_approval()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update coltivare_private.mcp_write_grants
  set approved_at = new.approved_at
  where owner_id = new.user_id and client_id = new.client_id
    and request_id = new.authorization_id and new.approved_at >= allowed_at;
  return null;
end;
$$;
revoke all on function coltivare_private.record_mcp_approval() from public;

create trigger coltivare_mcp_record_approval
  after update of status on auth.oauth_authorizations
  for each row when (old.status = 'pending' and new.status = 'approved')
  execute function coltivare_private.record_mcp_approval();

-- A new choice must never inherit the receipt from a previous request.
create or replace function public.coltivare_mcp_choose_access(request_id text, allow_write boolean)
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
    insert into coltivare_private.mcp_write_grants (owner_id, client_id, request_id, allowed_at)
    values (account, client, request_id, clock_timestamp())
      on conflict (owner_id, client_id) do update set request_id = excluded.request_id,
        allowed_at = excluded.allowed_at, approved_at = null;
  else
    delete from coltivare_private.mcp_write_grants where owner_id = account and client_id = client;
  end if;
end;
$$;

create or replace function coltivare_private.mcp_can_write(account uuid, client uuid, session uuid)
returns boolean language sql stable set search_path = '' as $$
  select exists (
    select 1 from coltivare_private.mcp_write_grants g
    join auth.oauth_consents c on c.user_id = g.owner_id and c.client_id = g.client_id
    join auth.sessions s on s.user_id = g.owner_id and s.oauth_client_id = g.client_id
    where g.owner_id = account and g.client_id = client and s.id = session
      and g.approved_at >= g.allowed_at
      and c.revoked_at is null and c.granted_at >= g.approved_at
      and s.created_at >= c.granted_at and (s.not_after is null or s.not_after > now())
  );
$$;
commit;
