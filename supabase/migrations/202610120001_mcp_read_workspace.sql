begin;

-- One statement sees a consistent snapshot of both tables. Unlike the app's
-- read RPC, this never provisions a workspace or acquires a row lock.
create function public.coltivare_mcp_read_workspace() returns jsonb
language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object(
    'records', coalesce((
      select jsonb_agg(payload order by id)
      from public.coltivare_records where owner_id = (select auth.uid())
    ), '[]'::jsonb),
    'histories', coalesce((
      select jsonb_agg(payload order by garden_id)
      from public.coltivare_histories where owner_id = (select auth.uid())
    ), '[]'::jsonb)
  );
$$;

revoke all on function public.coltivare_mcp_read_workspace() from public, anon;
grant execute on function public.coltivare_mcp_read_workspace() to authenticated;

commit;
