-- Defense in depth: if the Custom Access Token hook is ever disabled, OAuth
-- tokens must still be blocked from reading app tables directly via PostgREST.
begin;

alter policy coltivare_workspace_owner on public.coltivare_workspaces
  using (owner_id = (select auth.uid()) and nullif((select auth.jwt())->>'client_id', '') is null)
  with check (owner_id = (select auth.uid()) and nullif((select auth.jwt())->>'client_id', '') is null);

alter policy coltivare_record_owner on public.coltivare_records
  using (owner_id = (select auth.uid()) and nullif((select auth.jwt())->>'client_id', '') is null)
  with check (owner_id = (select auth.uid()) and nullif((select auth.jwt())->>'client_id', '') is null);

alter policy coltivare_history_owner on public.coltivare_histories
  using (owner_id = (select auth.uid()) and nullif((select auth.jwt())->>'client_id', '') is null)
  with check (owner_id = (select auth.uid()) and nullif((select auth.jwt())->>'client_id', '') is null);

notify pgrst, 'reload schema';
commit;
