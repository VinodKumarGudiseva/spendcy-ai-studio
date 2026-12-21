create table if not exists public.workload_drafts (
  id uuid primary key default gen_random_uuid(),
  owner_token_hash text not null,
  workloads jsonb not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint workload_drafts_owner_hash_check
    check (owner_token_hash ~ '^[a-f0-9]{64}$'),
  constraint workload_drafts_workloads_check
    check (
      jsonb_typeof(workloads) = 'array'
      and jsonb_array_length(workloads) between 1 and 1000
    )
);

create index if not exists workload_drafts_owner_updated_idx
  on public.workload_drafts (owner_token_hash, updated_at desc);

create table if not exists public.reports (
  id uuid primary key default gen_random_uuid(),
  draft_id uuid references public.workload_drafts(id) on delete set null,
  slug text not null unique,
  title text not null,
  status text not null default 'draft',
  workload_ids jsonb not null default '[]'::jsonb,
  report_data jsonb not null,
  share_password_protected boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  expires_at timestamptz,
  constraint reports_slug_check
    check (length(slug) between 32 and 128),
  constraint reports_status_check
    check (status in ('draft', 'published', 'expired')),
  constraint reports_workload_ids_check
    check (jsonb_typeof(workload_ids) = 'array'),
  constraint reports_data_check
    check (jsonb_typeof(report_data) = 'object')
);

create index if not exists reports_status_created_idx
  on public.reports (status, created_at desc);

create index if not exists reports_expiry_idx
  on public.reports (expires_at)
  where expires_at is not null;

create table if not exists public.leads (
  id uuid primary key default gen_random_uuid(),
  name text,
  email text not null,
  company text,
  role text,
  monthly_spend_band text,
  report_id uuid references public.reports(id) on delete set null,
  source text not null default 'direct',
  consent_given boolean not null default false,
  created_at timestamptz not null default now(),
  constraint leads_source_check
    check (source in ('public_report', 'landing_page', 'direct')),
  constraint leads_email_check
    check (length(email) between 3 and 320),
  constraint leads_name_check
    check (name is null or length(name) <= 120),
  constraint leads_company_check
    check (company is null or length(company) <= 160),
  constraint leads_role_check
    check (role is null or length(role) <= 120),
  constraint leads_spend_band_check
    check (
      monthly_spend_band is null
      or monthly_spend_band in (
        'under_50',
        '50_500',
        '500_1000',
        '1000_5000',
        '5000_10000',
        'over_10000',
        'not_sure'
      )
    )
);

create index if not exists leads_created_idx
  on public.leads (created_at desc);

create index if not exists leads_report_idx
  on public.leads (report_id);

alter table public.workload_drafts enable row level security;
alter table public.reports enable row level security;
alter table public.leads enable row level security;

revoke all on table public.workload_drafts from anon, authenticated;
revoke all on table public.reports from anon, authenticated;
revoke all on table public.leads from anon, authenticated;

grant all on table public.workload_drafts to service_role;
grant all on table public.reports to service_role;
grant all on table public.leads to service_role;
