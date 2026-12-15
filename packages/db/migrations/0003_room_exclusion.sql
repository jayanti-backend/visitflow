-- A room cannot hold two active interviews at overlapping times.
-- '[)' range: back-to-back slots (10:00-11:00, 11:00-12:00) are allowed.
ALTER TABLE interviews ADD CONSTRAINT interviews_room_no_overlap
  EXCLUDE USING gist (room_id WITH =, tstzrange(scheduled_start, scheduled_end, '[)') WITH &&)
  WHERE (room_id IS NOT NULL AND status IN ('SCHEDULED', 'IN_PROGRESS'));--> statement-breakpoint

ALTER TABLE interviews ADD CONSTRAINT interviews_end_after_start CHECK (scheduled_end > scheduled_start);--> statement-breakpoint

ALTER TABLE interviews ADD CONSTRAINT interviews_in_person_needs_room
  CHECK (mode = 'VIRTUAL' OR room_id IS NOT NULL);
