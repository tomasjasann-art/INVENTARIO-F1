create schema if not exists f1_dispatch;
--> statement-breakpoint
revoke all on schema f1_dispatch from public, anon, authenticated;
--> statement-breakpoint
create table if not exists f1_dispatch.dispatches (
  id uuid primary key,
  day date not null,
  revision integer not null default 1,
  data jsonb not null,
  guide bytea,
  guide_path text,
  guide_name text,
  guide_type text,
  voucher bytea,
  voucher_path text,
  voucher_name text,
  voucher_type text,
  pickup_key text,
  constraint dispatch_guide_required check (data->>'status' <> 'Despachado' or guide is not null or guide_path is not null),
  constraint dispatch_guide_metadata check (
    (num_nonnulls(guide, guide_path) = 0 and guide_name is null and guide_type is null) or
    (num_nonnulls(guide, guide_path) = 1 and guide_name is not null and guide_type is not null)
  ),
  constraint dispatch_voucher_metadata check (
    (num_nonnulls(voucher, voucher_path) = 0 and voucher_name is null and voucher_type is null and pickup_key is null) or
    (num_nonnulls(voucher, voucher_path) = 1 and voucher_name is not null and voucher_type is not null and pickup_key is not null)
  )
);
--> statement-breakpoint
create index if not exists dispatches_day_idx on f1_dispatch.dispatches (day, id);
--> statement-breakpoint
create table if not exists f1_dispatch.history (
  dispatch_id uuid not null references f1_dispatch.dispatches(id),
  revision integer not null,
  changed_at timestamptz not null default now(),
  actor text not null,
  data jsonb not null,
  guide_name text,
  voucher_name text,
  primary key (dispatch_id, revision)
);
--> statement-breakpoint
create table if not exists f1_dispatch.warehouse_users (
  user_id integer primary key references public.app_users(id) on delete cascade,
  role text not null check (role in ('ALMACEN', 'TRANSPORTE'))
);
--> statement-breakpoint
alter table f1_dispatch.dispatches enable row level security;
--> statement-breakpoint
alter table f1_dispatch.history enable row level security;
--> statement-breakpoint
alter table f1_dispatch.warehouse_users enable row level security;
--> statement-breakpoint
revoke all on all tables in schema f1_dispatch from public, anon, authenticated;

