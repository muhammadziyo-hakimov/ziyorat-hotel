-- Who actually stays in the room: one row per registered person, linked to the stay (and so to its room).
-- The booking contact (stays.guest_id) and the reference stay as they are; registration is separate.
ALTER TABLE guests ADD COLUMN birth_date TEXT;
ALTER TABLE guests ADD COLUMN nationality TEXT;
ALTER TABLE guests ADD COLUMN doc_number TEXT;

CREATE TABLE stay_occupants(
  id INTEGER PRIMARY KEY,
  stay_id INTEGER NOT NULL REFERENCES stays(id),
  guest_id INTEGER NOT NULL REFERENCES guests(id),
  position INTEGER NOT NULL CHECK(position > 0),
  passport_file TEXT,          -- random file name in private storage; never sent to a browser
  passport_type TEXT,
  passport_updated_at TEXT,
  created_at TEXT NOT NULL,
  created_by INTEGER,
  UNIQUE(stay_id, guest_id),   -- two entries are always two distinct people
  UNIQUE(stay_id, position)
);
CREATE INDEX occupants_guest ON stay_occupants(guest_id);

-- Stays where people already arrived: the booker is the one person we know was there.
-- A two-person stay therefore shows "1 of 2" and reception completes the second entry.
-- Future stays start empty; the first entry is prefilled from the booking when reception opens it.
INSERT INTO stay_occupants(stay_id, guest_id, position, created_at)
  SELECT id, guest_id, 1, created_at FROM stays WHERE status IN ('in_house', 'checked_out');
