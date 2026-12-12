-- Personal reflection (December 12, 2026). Run once in the Supabase SQL
-- editor, BEFORE deploying the backend that reads sketches.reflection.
--
-- 1. The reflection column: private to the sketch's owner.
-- 2. Field notes now follow the sketch, so notes a sketcher kept private
--    (notes_shared = false) move into that sketch's reflection, typed and
--    recorded, and stay private. Safe to run again: the move only runs when
--    the column is first added.
do $$
begin
  if not exists (select 1 from information_schema.columns
                 where table_name = 'sketches' and column_name = 'reflection') then
    alter table sketches add column reflection text;

    -- Voice reflections are sketch_notes of kind 'reflection'.
    alter table sketch_notes drop constraint if exists sketch_notes_kind_check;
    alter table sketch_notes add constraint sketch_notes_kind_check
      check (kind in ('voice', 'clip', 'reflection'));

    update sketch_notes set kind = 'reflection'
    where kind = 'voice'
      and sketch_id in (select id from sketches where notes_shared = false);

    update sketches set reflection = field_notes, field_notes = null
    where notes_shared = false
      and field_notes is not null and btrim(field_notes) <> '';
  end if;
end $$;

-- To check first how many sketches would move (run on its own, before):
-- select count(*) filter (where field_notes is not null and btrim(field_notes) <> '') as typed,
--        (select count(*) from sketch_notes n join sketches s on s.id = n.sketch_id
--          where n.kind = 'voice' and s.notes_shared = false) as voice
-- from sketches where notes_shared = false;
