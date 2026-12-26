-- Only for the isolated test database; Supabase already supplies these objects.
create role anon;
create role authenticated;
create role authenticator;
create role service_role;
create role supabase_auth_admin;
create schema auth;
create table auth.users (id uuid primary key);
create table auth.oauth_clients (id uuid primary key);
create table auth.oauth_authorizations (authorization_id text primary key, user_id uuid, client_id uuid, status text, expires_at timestamptz, approved_at timestamptz);
create table auth.oauth_consents (user_id uuid, client_id uuid, granted_at timestamptz, revoked_at timestamptz);
create table auth.sessions (id uuid primary key, user_id uuid, oauth_client_id uuid, created_at timestamptz, not_after timestamptz);
create function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid;
$$;
create function auth.jwt() returns jsonb language sql stable as $$
  select nullif(current_setting('request.jwt.claims', true), '')::jsonb;
$$;
grant usage on schema auth to authenticated, anon;
grant execute on function auth.uid() to authenticated, anon;
insert into auth.users values ('11111111-1111-4111-8111-111111111111'), ('22222222-2222-4222-8222-222222222222');
