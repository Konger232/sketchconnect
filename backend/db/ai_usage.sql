-- Daily limits on AI calls (app/core/ai_limits.py, December 10, 2026).
-- Run once in the Supabase SQL editor.
create table if not exists ai_usage (
  sketcher_id uuid not null,
  kind text not null,
  day date not null,
  count integer not null default 0,
  primary key (sketcher_id, kind, day)
);
alter table ai_usage enable row level security;
