-- Migration: Cơ chế ưu tiên nguồn từ mới (Source Priority) cho hàng đợi state = 0
-- Chạy 1 lần trong Supabase > SQL Editor.

alter table public.reviews
  add column if not exists priority   smallint not null default 1,
  add column if not exists created_at timestamptz not null default now();

-- Giữ thứ tự FIFO lịch sử cho các thẻ state = 0 đã có trước khi thêm cột created_at
update public.reviews
set created_at = least(created_at, next_review_at)
where state = 0
  and next_review_at is not null;

create index if not exists reviews_user_new_priority_idx
  on public.reviews (user_id, state, priority desc, created_at asc);

notify pgrst, 'reload schema';
