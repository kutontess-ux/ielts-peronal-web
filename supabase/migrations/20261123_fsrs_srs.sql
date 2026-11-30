-- Migration: Nâng cấp hệ thống SRS từ Leitner sang FSRS-6 (Pha 1)
-- Chạy 1 lần trong Supabase > SQL Editor.

-- 1. Bổ sung các cột FSRS cho bảng public.reviews
alter table public.reviews
  add column if not exists state          smallint not null default 0,
  add column if not exists stability      double precision not null default 0,
  add column if not exists difficulty     double precision not null default 0,
  add column if not exists elapsed_days   integer not null default 0,
  add column if not exists scheduled_days integer not null default 0,
  add column if not exists reps           integer not null default 0,
  add column if not exists lapses         integer not null default 0,
  add column if not exists last_review    timestamptz,
  add column if not exists is_leech       boolean not null default false;

create index if not exists reviews_user_state_due_idx
  on public.reviews (user_id, state asc, next_review_at asc);

create index if not exists reviews_user_leech_idx
  on public.reviews (user_id, is_leech)
  where is_leech = true;

-- 2. Backfill an toàn từ dữ liệu Leitner (level 1..5) sang FSRS
-- Giữ nguyên next_review_at hiện tại để không tạo đột biến tải ôn sau khi migrate.
update public.reviews
set
  state = 2,
  reps = greatest(level, 1),
  stability = case
    when level = 1 then 1.0
    when level = 2 then 3.0
    when level = 3 then 7.0
    when level = 4 then 14.0
    else 30.0
  end,
  difficulty = case
    when level = 1 then 5.2
    when level = 2 then 5.0
    when level = 3 then 4.8
    when level = 4 then 4.5
    else 4.2
  end,
  scheduled_days = case
    when level = 1 then 1
    when level = 2 then 3
    when level = 3 then 7
    when level = 4 then 14
    else 30
  end,
  last_review = coalesce(last_review, last_reviewed_at)
where reps = 0
  and state = 0
  and level is not null;

-- 3. Tạo bảng public.review_logs để lưu lịch sử phục vụ tối ưu hóa FSRS sau này
-- Lưu ý: public.reviews(id) được tạo với kiểu bigint ở migration 20261118_multi_user_admin.sql
create table if not exists public.review_logs (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null references auth.users(id) on delete cascade,
  review_id      bigint not null references public.reviews(id) on delete cascade,
  rating         smallint not null check (rating between 1 and 4),
  mode           text not null check (mode in ('type', 'choice')),
  direction      text not null check (direction in ('L2_TO_L1', 'L1_TO_L2')),
  used_hint      boolean not null default false,
  response_ms    integer,
  elapsed_days   integer not null,
  scheduled_days integer not null,
  reviewed_at    timestamptz not null default now()
);

create index if not exists review_logs_user_reviewed_idx
  on public.review_logs (user_id, reviewed_at desc);

create index if not exists review_logs_review_idx
  on public.review_logs (review_id, reviewed_at desc);

alter table public.review_logs enable row level security;

drop policy if exists "review_logs_own_all" on public.review_logs;
create policy "review_logs_own_all"
  on public.review_logs for all
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

notify pgrst, 'reload schema';
