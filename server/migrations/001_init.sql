-- Ziyorat booking system: first schema.
-- Dates are local (Asia/Tashkent) 'YYYY-MM-DD'. Times of day are minutes after local midnight.
-- A stay occupies the nights [check_in, check_out): the check-out day is free for the next guest.

CREATE TABLE staff(
  id INTEGER PRIMARY KEY,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name TEXT NOT NULL,
  role TEXT NOT NULL CHECK(role IN ('hotel','spa','manager')),
  pw_hash TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);
CREATE TABLE sessions(
  token_hash TEXT PRIMARY KEY,
  staff_id INTEGER NOT NULL REFERENCES staff(id),
  expires_at TEXT NOT NULL
);
CREATE TABLE audit(
  id INTEGER PRIMARY KEY,
  at TEXT NOT NULL,
  staff_id INTEGER,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  entity TEXT,
  entity_id INTEGER,
  details TEXT
);
CREATE INDEX audit_entity ON audit(entity, entity_id);

-- operational rules (used by the server immediately)
CREATE TABLE settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
-- guest-facing texts with a draft and a published version
CREATE TABLE content(key TEXT PRIMARY KEY, draft TEXT NOT NULL, published TEXT, updated_at TEXT, published_at TEXT);

CREATE TABLE guests(
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  phone TEXT,
  email TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE room_types(
  id INTEGER PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  max_guests INTEGER NOT NULL CHECK(max_guests > 0),
  sort INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  draft TEXT NOT NULL,
  published TEXT
);
CREATE TABLE rooms(
  id INTEGER PRIMARY KEY,
  number TEXT NOT NULL UNIQUE,
  room_type_id INTEGER NOT NULL REFERENCES room_types(id),
  active INTEGER NOT NULL DEFAULT 1,
  clean INTEGER NOT NULL DEFAULT 1,
  notes TEXT
);
-- maintenance: the room is out of service for the nights [start_date, end_date)
CREATE TABLE room_blocks(
  id INTEGER PRIMARY KEY,
  room_id INTEGER NOT NULL REFERENCES rooms(id),
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  reason TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  created_by INTEGER
);
CREATE TABLE stays(
  id INTEGER PRIMARY KEY,
  ref TEXT NOT NULL UNIQUE,
  token_hash TEXT UNIQUE,
  guest_id INTEGER NOT NULL REFERENCES guests(id),
  room_type_id INTEGER NOT NULL REFERENCES room_types(id),
  room_id INTEGER REFERENCES rooms(id),
  check_in TEXT NOT NULL,
  check_out TEXT NOT NULL,
  guests INTEGER NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('confirmed','in_house','checked_out','cancelled','no_show')),
  source TEXT NOT NULL CHECK(source IN ('online','phone','walk_in')),
  lang TEXT,
  notes TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  checked_in_at TEXT,
  checked_out_at TEXT,
  cancelled_at TEXT,
  CHECK(check_out > check_in)
);
CREATE INDEX stays_dates ON stays(check_in, check_out);

-- spa, amenities (pools, gym, sauna) and dining: one table, one set of opening hours
CREATE TABLE facilities(
  id INTEGER PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL CHECK(kind IN ('spa','amenity','dining')),
  mode TEXT NOT NULL DEFAULT 'none' CHECK(mode IN ('none','open','exclusive','shared')),
  capacity INTEGER,
  session_min INTEGER,
  guests_only INTEGER NOT NULL DEFAULT 1,
  included INTEGER NOT NULL DEFAULT 1,
  season_from TEXT,
  season_to TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  sort INTEGER NOT NULL DEFAULT 0,
  draft TEXT NOT NULL,
  published TEXT
);
-- no row for a weekday = closed that day (weekday 0 = Monday)
CREATE TABLE facility_hours(
  facility_id INTEGER NOT NULL REFERENCES facilities(id),
  weekday INTEGER NOT NULL CHECK(weekday BETWEEN 0 AND 6),
  open_min INTEGER NOT NULL,
  close_min INTEGER NOT NULL,
  PRIMARY KEY(facility_id, weekday),
  CHECK(close_min > open_min)
);
-- closures: dates inclusive; start_min/end_min NULL = the whole day
CREATE TABLE closures(
  id INTEGER PRIMARY KEY,
  target TEXT NOT NULL CHECK(target IN ('facility','therapist','troom','equipment')),
  target_id INTEGER NOT NULL,
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  start_min INTEGER,
  end_min INTEGER,
  reason TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  created_by INTEGER
);

CREATE TABLE amenity_bookings(
  id INTEGER PRIMARY KEY,
  ref TEXT NOT NULL UNIQUE,
  facility_id INTEGER NOT NULL REFERENCES facilities(id),
  stay_id INTEGER REFERENCES stays(id),
  guest_id INTEGER NOT NULL REFERENCES guests(id),
  date TEXT NOT NULL,
  start_min INTEGER NOT NULL,
  end_min INTEGER NOT NULL,
  party INTEGER NOT NULL DEFAULT 1 CHECK(party > 0),
  status TEXT NOT NULL CHECK(status IN ('booked','entered','cancelled')),
  created_at TEXT NOT NULL,
  created_by INTEGER
);
CREATE INDEX amenity_date ON amenity_bookings(facility_id, date);
CREATE TABLE amenity_entries(
  id INTEGER PRIMARY KEY,
  facility_id INTEGER NOT NULL REFERENCES facilities(id),
  stay_id INTEGER REFERENCES stays(id),
  booking_id INTEGER REFERENCES amenity_bookings(id),
  party INTEGER NOT NULL DEFAULT 1,
  at TEXT NOT NULL,
  date TEXT NOT NULL,
  staff_id INTEGER
);

CREATE TABLE treatment_rooms(
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE equipment(
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  quantity INTEGER NOT NULL DEFAULT 1 CHECK(quantity >= 0),
  active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE treatments(
  id INTEGER PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  category TEXT NOT NULL,
  duration_min INTEGER NOT NULL CHECK(duration_min > 0),
  cleanup_min INTEGER NOT NULL DEFAULT 15 CHECK(cleanup_min >= 0),
  therapists_needed INTEGER NOT NULL DEFAULT 1 CHECK(therapists_needed IN (1,2)),
  room_kind TEXT NOT NULL,
  equipment_id INTEGER REFERENCES equipment(id),
  active INTEGER NOT NULL DEFAULT 1,
  sort INTEGER NOT NULL DEFAULT 0,
  draft TEXT NOT NULL,
  published TEXT
);
CREATE TABLE therapists(
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE therapist_skills(
  therapist_id INTEGER NOT NULL REFERENCES therapists(id),
  treatment_id INTEGER NOT NULL REFERENCES treatments(id),
  PRIMARY KEY(therapist_id, treatment_id)
);
-- weekly shifts (weekday 0 = Monday) with an optional break
CREATE TABLE shifts(
  id INTEGER PRIMARY KEY,
  therapist_id INTEGER NOT NULL REFERENCES therapists(id),
  weekday INTEGER NOT NULL CHECK(weekday BETWEEN 0 AND 6),
  start_min INTEGER NOT NULL,
  end_min INTEGER NOT NULL,
  break_start INTEGER,
  break_end INTEGER,
  CHECK(end_min > start_min)
);
-- busy time of therapist, room and equipment = [start_min, busy_end_min) (treatment + cleanup)
CREATE TABLE appointments(
  id INTEGER PRIMARY KEY,
  ref TEXT NOT NULL UNIQUE,
  token_hash TEXT UNIQUE,
  guest_id INTEGER NOT NULL REFERENCES guests(id),
  treatment_id INTEGER NOT NULL REFERENCES treatments(id),
  therapist_id INTEGER NOT NULL REFERENCES therapists(id),
  therapist2_id INTEGER REFERENCES therapists(id),
  troom_id INTEGER NOT NULL REFERENCES treatment_rooms(id),
  date TEXT NOT NULL,
  start_min INTEGER NOT NULL,
  end_min INTEGER NOT NULL,
  busy_end_min INTEGER NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('booked','arrived','completed','no_show','cancelled')),
  source TEXT NOT NULL CHECK(source IN ('online','phone','walk_in')),
  stay_id INTEGER REFERENCES stays(id),
  stay_hint TEXT,
  lang TEXT,
  notes TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX appt_date ON appointments(date);

-- bookings that need a person to look at them (closures, changed hours, changed stay dates)
CREATE TABLE flags(
  id INTEGER PRIMARY KEY,
  entity TEXT NOT NULL CHECK(entity IN ('stay','appointment','amenity')),
  entity_id INTEGER NOT NULL,
  kind TEXT NOT NULL,
  message TEXT NOT NULL,
  created_at TEXT NOT NULL,
  resolved_at TEXT,
  resolved_by INTEGER
);
CREATE INDEX flags_open ON flags(resolved_at, entity, entity_id);

-- one booking per idempotency key: a retried request gets the first answer back
CREATE TABLE idempotency(
  key TEXT PRIMARY KEY,
  scope TEXT NOT NULL,
  response TEXT NOT NULL,
  created_at TEXT NOT NULL
);
