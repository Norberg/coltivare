-- Allow seed ("Fröer") records in cloud workspaces.
alter table public.coltivare_records
  drop constraint if exists coltivare_records_kind_check;

alter table public.coltivare_records
  add constraint coltivare_records_kind_check
  check (
    kind in (
      'workspace',
      'garden',
      'object',
      'plantGrid',
      'plant',
      'seed',
      'planting',
      'placement',
      'event'
    )
  );
