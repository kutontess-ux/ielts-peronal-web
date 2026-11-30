-- Migration: Bổ sung telemetry tối ưu tham số FSRS-6 cho bảng public.review_logs
-- Chạy 1 lần trong Supabase > SQL Editor (sau 20261123_fsrs_srs.sql).
-- Lưu ý: Giữ nguyên cột direction ('L2_TO_L1' | 'L1_TO_L2') đã tồn tại.

alter table public.review_logs
  add column if not exists rating_raw       smallint,
  add column if not exists rating_final     smallint,
  add column if not exists downgrade_reason text,
  add column if not exists char_count       integer;

-- Backfill an toàn cho bản ghi cũ:
-- Chỉ điền rating_final = rating; giữ rating_raw, downgrade_reason, char_count = NULL (không đoán).
update public.review_logs
set rating_final = rating
where rating_final is null;

-- Bổ sung CHECK constraints (idempotent qua drop + add)
alter table public.review_logs
  drop constraint if exists review_logs_rating_raw_check,
  add constraint review_logs_rating_raw_check
    check (rating_raw is null or rating_raw between 1 and 4);

alter table public.review_logs
  drop constraint if exists review_logs_rating_final_check,
  add constraint review_logs_rating_final_check
    check (rating_final is null or rating_final between 1 and 4);

alter table public.review_logs
  drop constraint if exists review_logs_downgrade_reason_check,
  add constraint review_logs_downgrade_reason_check
    check (
      downgrade_reason is null
      or downgrade_reason in ('hint', 'multiple_choice', 'typo', 'none')
    );

alter table public.review_logs
  drop constraint if exists review_logs_char_count_check,
  add constraint review_logs_char_count_check
    check (char_count is null or char_count >= 0);

notify pgrst, 'reload schema';
