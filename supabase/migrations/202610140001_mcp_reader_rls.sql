begin;

-- Hosted postgres cannot always grant access to Supabase's managed auth schema.
-- PostgREST sets request.jwt.claims from the verified access token. Compare the
-- signed subject to the row owner without relying on USAGE on auth.
alter policy coltivare_mcp_read_records on public.coltivare_records
  using (owner_id::text = (select nullif(current_setting('request.jwt.claims', true), '')::jsonb->>'sub'));
alter policy coltivare_mcp_read_histories on public.coltivare_histories
  using (owner_id::text = (select nullif(current_setting('request.jwt.claims', true), '')::jsonb->>'sub'));

-- SECURITY INVOKER applies the reader's SELECT policies to both tables.
create or replace function public.coltivare_mcp_read_workspace() returns jsonb
language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object(
    'records', coalesce((select jsonb_agg(payload order by id) from public.coltivare_records), '[]'::jsonb),
    'histories', coalesce((select jsonb_agg(payload order by garden_id) from public.coltivare_histories), '[]'::jsonb)
  );
$$;

notify pgrst, 'reload schema';
commit;
