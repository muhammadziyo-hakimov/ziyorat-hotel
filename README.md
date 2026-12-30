# Ziyorat Luxury — website, online booking and staff panel

- **Public site:** 12 pages in Russian (main), English (`en/`) and Uzbek (`uz/`).
- **Online booking:** guests can book a room (`book-room.html`) or a spa treatment (`book-spa.html`), with no payment and no account. They can then change or cancel with their private link (`my-booking.html#t=…`).
- **Staff panel:** `/admin/`, for hotel reception, spa reception and the manager.
- **Server:** one Python server (`server/`, standard library only) runs the site, the booking API and the staff panel. All bookings live in one SQLite database (`data/ziyorat.db`).

Requirements: Python 3.11 or newer. Nothing to install.

## Run it

```
python server/manage.py init                                    # create the database and load the catalog from the website
python server/manage.py create-user admin --role manager --name "Your Name"   # first manager (asks for a password)
python server/app.py                                            # http://127.0.0.1:8765/   staff panel: http://127.0.0.1:8765/admin/
```

**Database migrations.** `init` and `app.py` apply every file in `server/migrations/` that has not run yet, in order. They record what ran in the table `schema_migrations`. For a schema change, add a new file such as `003_….sql` and never edit one that has already run.
- `001_init.sql`: bookings, spa, amenities, staff.
- `002_room_guests.sql`: who actually stays in each room (`stay_occupants`), plus birth date, nationality and document number on guest profiles.
  - Stays that were already in the hotel or checked out get their booker as guest 1. A two-person stay therefore shows "1 из 2" until reception adds the second person.
  - Reservations, guest profiles and spa appointments are kept as they are.

**Passport photos (private storage).**
- **Where:** `data/private/passports/`, next to the database. Set `ZIYORAT_PRIVATE_DIR` to keep them somewhere else.
- **Who can see them:** files get random names and are only given out through the staff API, to hotel reception and managers. Never put this folder on a public web server.
- **On the host:** restrict the folder to the account that runs the server. Back it up together with the database.

**Before the live site can take bookings,** a manager must enter in the staff panel the real data that the website does not contain:
- room numbers (Каталог → Номера);
- opening hours for the spa, pools, gym and restaurant (Каталог → Объекты и часы → Часы работы);
- therapists, their treatments and shifts;
- treatment rooms (Кабинеты) and equipment;
- prices, if they should be shown (Тексты и цены на сайте; empty = not shown);
- amenity rules (open access, exclusive sessions or shared sessions with a place limit).

`init` also loads policy texts and settings that need checking. These are defaults written for this system, not facts from the hotel:
- the 24-hour room / 3-hour spa change deadlines;
- check-in 14:00 and check-out 12:00.

## Try it locally with demo data

```
python server/manage.py --db data/demo.db seed-demo --demo-only   # placeholder rooms, 3 therapists, hours + 3 test accounts
python server/app.py --db data/demo.db                            # or: python tools/serve.py
```

- **Test accounts:** written to `data/demo-credentials.txt` (`manager`, `reception`, `spa`).
- **Test roles:** log in at `/admin/` with each account. Reception sees Отель, spa sees Спа, and the manager sees everything plus Управление.
- **Demo only:** the demo data is invented. Never use `data/demo.db` or the demo accounts on the live site. Delete `data/demo.db` and `data/demo-credentials.txt` before going live.

## Tests

```
python server/test_api.py     # 22 API tests on a throw-away database
node tools/e2e.mjs            # the booking scenarios clicked through the real pages (headless Chrome)
python tools/build.py         # rebuild pages; fails on a missing translation, a broken link or a placeholder
node tools/phone-load.mjs     # phone loading on slow 4G with a 4x slower CPU (BASE=http://127.0.0.1:8765/)
```

`test_api.py` covers:
- races for the last room, the last amenity place and the last spa slot;
- repeated submissions (double click, network retry);
- the private link versus the short reference;
- role permissions;
- spa cleanup time;
- check-in, check-out and cleaning;
- changes to opening hours;
- guests in the room: progress such as "1 из 2", the same person twice, single stays, older stays, the database upgrade;
- passport photos: one per person, replacing, refused bad files, no access for the public or the spa;
- spa appointments for the second guest of a room.

## Change text, prices or hours

- **Page texts:** edit `src/pages/` or `src/partials/` and run `python tools/build.py`.
  - Every text has three versions side by side: `[[Русский || English || Oʻzbek]]`.
  - Do not edit the generated `.html` files: the next build overwrites them.
- **Booking-form texts** (all three languages): `src/partials/bk-i18n.html`.
- **Live data from the staff panel:**
  - **Prices:** shown on `rooms.html`, `spa.html` and the booking pages.
  - **Opening hours and season:** shown on `pools.html`, `gym.html`, `dining.html` and `spa.html`. The same hours limit what can be booked.
  - **Room and treatment descriptions and policies:** Тексты и цены на сайте (draft, preview, publish).
  - **Access to pools and gym** (hotel guests only, included or paid, session rules): shown on the site only after the manager ticks «Правила доступа проверены — показывать на сайте» for that place. Planned closures for the next 30 days are shown too (dates only, never the reason).
- **Anything not entered yet** shows a fallback such as «Цену уточните на ресепшене» / "Ask reception for the rate". A missing or zero price is never shown as a price.
- Room sizes and the conference hall capacity are not on the site until there are verified figures to add to `src/pages/rooms.html` and `src/pages/conference.html`.

## Put it online

- **Run the server:** run `server/app.py` on the hosting server behind HTTPS, with `ZIYORAT_SECURE_COOKIE=1`. A plain file host is not enough any more.
- **Never publish:**
  - `data/`;
  - `files/` (original photos and videos);
  - `src/`, `tools/`, `_unused-v1/`, the `.md` files.

  The server itself only serves the site pages, `assets/`, `en/`, `uz/` and `admin/`.
- **Back up:** copy `data/ziyorat.db` and `data/private/` every day.
- **Search-engine domain:** set at the top of `tools/build.py` (`SITE`).

## Not in this version

- **Payment:** deposits, card details, invoices and refunds.
- **E-mail:** no mail server is configured, so confirmations are shown on screen with the private link. Reception can issue a new link from a booking.
- **Staff panel language:** Russian only.

## Media tools (only needed to re-make photos or videos)

- `tools/make_hero.py desktop|mobile`: home-page video from the two 4K spa videos.
- `tools/make_media.py`: facility videos and 4K stills. `videos v-pool` rebuilds one clip; `posters` remakes every video still from its own first frame. Clips are trimmed automatically so a loop never flashes a frame of the next scene.
- `tools/sweep.mjs <outdir> <width> <height>`: screen-by-screen screenshots of every page, for design reviews.
- `tools/day-check.mjs [width height]` and `tools/hero-check.mjs width height [mobile]`: design regression checks for the home page ("Один день" captions fit on screen; hero text stays clear of the arch; header controls share one height).
- `tools/make_photos.py [name …]`: the December 2026 professional photos. It reads the folders next to the project (`Deluxe`, `Twin`, `Lux`, `Appartament`, `Spa`, `Restorant`, `Konferens`, `Fasad`, `Basseyn`) and never changes them. Each photo gets four files: `NAME.webp` (full screen), `NAME-s.webp` (gallery), `NAME-p.webp` and `NAME-ps.webp` (upright, for the arches). In a page use `NAME-p.webp`: the build adds the small version for phones by itself. After re-making a photo give it a new name, because browsers keep pictures for an hour.
- `tools/enhance_photos.py`: older room and food photos. Only the romantic-setup, breakfast and a few "people" pictures are still in use.
- `tools/check_page.mjs`: opens a page in headless Chrome, scrolls it like a visitor and reports problems.

Libraries in `assets/vendor/`: GSAP 3.15 (free "no charge" licence) and Lenis 1.3 (MIT).
