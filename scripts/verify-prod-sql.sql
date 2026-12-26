-- Read-only verification script for Supabase SQL Editor.
-- Run after applying migrations or Supabase Auth upgrades to detect drift.

-- 1. Verify RLS is enabled on all Coltivare tables.
select schemaname, tablename, rowsecurity
from pg_tables
where tablename like 'coltivare_%'
order by schemaname, tablename;

-- 2. Verify active RLS policies (authenticated policies should include client_id guard).
select schemaname, tablename, policyname, roles, cmd, qual, with_check
from pg_policies
where tablename like 'coltivare_%'
order by tablename, policyname;

-- 3. Verify table privileges (anon should have none; authenticated SELECT only).
select t.tablename,
       r.rolname,
       has_table_privilege(r.oid, format('%I.%I', t.schemaname, t.tablename), 'SELECT') as sel,
       has_table_privilege(r.oid, format('%I.%I', t.schemaname, t.tablename), 'INSERT') as ins,
       has_table_privilege(r.oid, format('%I.%I', t.schemaname, t.tablename), 'UPDATE') as upd,
       has_table_privilege(r.oid, format('%I.%I', t.schemaname, t.tablename), 'DELETE') as del
from pg_tables t
cross join pg_roles r
where t.schemaname = 'public'
  and t.tablename like 'coltivare_%'
  and r.rolname in ('anon', 'authenticated', 'coltivare_mcp_reader')
order by t.tablename, r.rolname;

-- 4. Verify function privileges and SECURITY DEFINER / search_path settings.
select n.nspname as schema,
       p.proname as func,
       pg_get_function_identity_arguments(p.oid) as args,
       p.prosecdef as security_definer,
       p.proconfig as config,
       array_agg(r.rolname order by r.rolname) as execute_roles
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
join pg_roles r on has_function_privilege(r.oid, p.oid, 'EXECUTE')
where (p.proname like 'coltivare_%' or n.nspname = 'coltivare_private')
  and r.rolname in ('public', 'anon', 'authenticated', 'coltivare_mcp_reader', 'service_role', 'supabase_auth_admin')
group by 1, 2, 3, 4, 5
order by 1, 2;

-- 5. Verify the OAuth approval receipt trigger on auth.oauth_authorizations is enabled.
select tgname, tgenabled, pg_get_triggerdef(oid) as definition
from pg_trigger
where tgname = 'coltivare_mcp_record_approval';

-- 6. Audit users, registered OAuth clients, consents, and MCP write grants.
select count(*) as user_count from auth.users;
select id, client_name, created_at from auth.oauth_clients order by created_at desc;
select user_id, client_id, granted_at, revoked_at from auth.oauth_consents order by granted_at desc;
select owner_id, client_id, allowed_at, approved_at from coltivare_private.mcp_write_grants;
