-- 163: Demo requests from myfintracker.com/contact.
-- Run once in the Supabase SQL editor after 162. Safe to re-run.
--
-- The contact form posts to /api/contact/demo, which emails support@myfintracker.com
-- through Resend and also saves the request here, so a lead is kept even if the email
-- fails. Only the server (service role) writes or reads this table: RLS is on and there
-- are no policies, so the browser can neither insert nor list requests.
-- This is platform data, not a workspace's, so it is not part of workspace backup.

create table if not exists public.demo_requests (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  name text not null check (char_length(name) between 1 and 80),
  business text not null check (char_length(business) between 1 and 120),
  phone text not null check (char_length(phone) between 1 and 20),
  email text check (email is null or char_length(email) <= 120),
  message text not null check (char_length(message) between 1 and 2000),
  emailed boolean not null default false,
  source_host text,
  handled_at timestamptz
);

create index if not exists demo_requests_created_at_idx on public.demo_requests (created_at desc);

alter table public.demo_requests enable row level security;
revoke all on public.demo_requests from anon, authenticated;
