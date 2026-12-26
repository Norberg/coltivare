begin;

-- Ensure history row exists for owner 1 so all three tables are verified.
insert into public.coltivare_histories (owner_id, garden_id, payload)
values (
  '11111111-1111-4111-8111-111111111111',
  'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  '{"id":"bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb","undo":[],"redo":[]}'
)
on conflict do nothing;

set local role authenticated;
set local request.jwt.claim.sub = '11111111-1111-4111-8111-111111111111';

-- Ordinary app session (no client_id) can read its own tables.
set local request.jwt.claims = '{"sub":"11111111-1111-4111-8111-111111111111","role":"authenticated"}';
do $$ begin
  if (select count(*) from public.coltivare_workspaces) <> 1 then
    raise exception 'Ordinary app session cannot read its own workspace';
  end if;
  if (select count(*) from public.coltivare_records) < 1 then
    raise exception 'Ordinary app session cannot read its own records';
  end if;
  if (select count(*) from public.coltivare_histories) < 1 then
    raise exception 'Ordinary app session cannot read its own histories';
  end if;
end $$;

-- OAuth token that fell back to authenticated (e.g. if hook was disabled) sees 0 rows.
set local request.jwt.claims = '{"sub":"11111111-1111-4111-8111-111111111111","role":"authenticated","client_id":"misconfigured-oauth"}';
do $$ begin
  if (select count(*) from public.coltivare_workspaces) <> 0 then
    raise exception 'OAuth token bypassed workspace RLS';
  end if;
  if (select count(*) from public.coltivare_records) <> 0 then
    raise exception 'OAuth token bypassed record RLS';
  end if;
  if (select count(*) from public.coltivare_histories) <> 0 then
    raise exception 'OAuth token bypassed history RLS';
  end if;
end $$;

rollback;
select 'PASS: authenticated RLS blocks OAuth tokens even if Custom Access Token hook is disabled';
