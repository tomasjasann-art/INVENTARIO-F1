begin;
create schema if not exists f1_dispatch_preview;
revoke all on schema f1_dispatch_preview from public, anon, authenticated;
create table if not exists f1_dispatch_preview.dispatches (
  id uuid primary key,
  day date not null,
  revision integer not null default 1,
  data jsonb not null,
  guide bytea,
  guide_name text,
  guide_type text,
  constraint dispatch_guide_required check (data->>'status' <> 'Despachado' or guide is not null),
  constraint dispatch_guide_metadata check (
    (guide is null and guide_name is null and guide_type is null) or
    (guide is not null and guide_name is not null and guide_type is not null)
  )
);
create index if not exists dispatches_day_idx on f1_dispatch_preview.dispatches (day, id);
create table if not exists f1_dispatch_preview.history (
  dispatch_id uuid not null references f1_dispatch_preview.dispatches(id),
  revision integer not null,
  changed_at timestamptz not null default now(),
  actor text not null,
  data jsonb not null,
  guide_name text,
  primary key (dispatch_id, revision)
);
alter table f1_dispatch_preview.dispatches enable row level security;
alter table f1_dispatch_preview.history enable row level security;
create table if not exists f1_dispatch_preview.warehouse_users (
  user_id integer primary key references public.app_users(id) on delete cascade
);
alter table f1_dispatch_preview.warehouse_users enable row level security;
alter table f1_dispatch_preview.warehouse_users add column if not exists role text not null default 'ALMACEN' check (role in ('ALMACEN', 'TRANSPORTE'));
alter table f1_dispatch_preview.dispatches
  add column if not exists voucher bytea,
  add column if not exists voucher_name text,
  add column if not exists voucher_type text,
  add column if not exists pickup_key text;
alter table f1_dispatch_preview.history add column if not exists voucher_name text;
alter table f1_dispatch_preview.dispatches
  add column if not exists guide_path text,
  add column if not exists voucher_path text,
  drop constraint if exists dispatch_guide_required,
  drop constraint if exists dispatch_guide_metadata;
alter table f1_dispatch_preview.dispatches
  add constraint dispatch_guide_required check (data->>'status' <> 'Despachado' or guide is not null or guide_path is not null),
  add constraint dispatch_guide_metadata check (
    (num_nonnulls(guide, guide_path) = 0 and guide_name is null and guide_type is null) or
    (num_nonnulls(guide, guide_path) = 1 and guide_name is not null and guide_type is not null)
  );
revoke all on all tables in schema f1_dispatch_preview from public, anon, authenticated;
commit;
