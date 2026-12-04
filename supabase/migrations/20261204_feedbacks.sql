-- Migration: Bảng lưu góp ý / feedback từ người dùng gửi về quản trị viên
-- Chạy 1 lần trong Supabase > SQL Editor.

create table if not exists public.feedbacks (
  id         bigint generated always as identity primary key,
  user_id    uuid references auth.users(id) on delete set null,
  user_email text not null default '',
  user_name  text not null default '',
  category   text not null default 'general' check (category in ('bug', 'feature', 'general')),
  message    text not null check (char_length(message) between 3 and 2000),
  page_url   text not null default '',
  status     text not null default 'new' check (status in ('new', 'resolved')),
  created_at timestamptz not null default now()
);

create index if not exists feedbacks_created_at_idx
  on public.feedbacks (created_at desc);

create index if not exists feedbacks_status_created_idx
  on public.feedbacks (status, created_at desc);

alter table public.feedbacks enable row level security;

drop policy if exists "feedbacks_insert_own" on public.feedbacks;
create policy "feedbacks_insert_own"
  on public.feedbacks for insert
  to authenticated
  with check (auth.uid() = user_id);
