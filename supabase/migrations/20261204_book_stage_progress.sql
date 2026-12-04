-- Migration: Lưu tiến độ Lộ trình Chặng học Bộ sách theo từng người dùng (public.book_stage_progress)
-- Chạy 1 lần trong Supabase > SQL Editor.

create table if not exists public.book_stage_progress (
  id               bigint generated always as identity primary key,
  user_id          uuid not null references auth.users(id) on delete cascade,
  book_id          text not null,
  stage_id         text not null,
  status           text not null default 'in_progress'
                     check (status in ('not_started', 'in_progress', 'completed')),
  best_score       smallint check (best_score is null or (best_score between 0 and 100)),
  last_score       smallint check (last_score is null or (last_score between 0 and 100)),
  last_mode        text,
  learned_word_ids bigint[] not null default '{}',
  study_count      int not null default 0,
  last_studied_at  timestamptz,
  completed_at     timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (user_id, stage_id)
);

create index if not exists book_stage_progress_user_book_idx
  on public.book_stage_progress (user_id, book_id);

alter table public.book_stage_progress enable row level security;

drop policy if exists "book_stage_progress_own_all" on public.book_stage_progress;
create policy "book_stage_progress_own_all"
  on public.book_stage_progress for all
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

notify pgrst, 'reload schema';
