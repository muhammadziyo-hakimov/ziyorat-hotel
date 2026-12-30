# Handover — website and booking improvements (30 November 2026)

All testing used throw-away databases with fictitious guests and clearly marked sample images. The live database (`data/ziyorat.db`) and the demo database were not used for testing.

## What changed

### Facts on the site (no invented values)
- **Placeholders removed in RU, EN and UZ:** `000 000` (home, rooms, spa menu), `__ м²`, `Capacity: __ people`, `__:__` hours, `__ – __` season.
- **What shows instead:**
  - A real value, when the manager has entered it in the staff panel.
  - Otherwise a fallback such as "Ask reception for the rate", "price on request" or "ask reception", with a tap-to-call link where it helps.
  - Room sizes are removed until verified figures exist.
- **Zero prices:** a missing or zero price is never shown as a price, on the pages or in booking.
- **Build guard:** `tools/build.py` now fails if a placeholder (`000 000`, `__:__`, `__ м`, `: __ `, `__ – __`) would reach a published page.
- **60/90-minute massages:** the spa menu shows both prices only when both are set.

### Rates, totals and offers
- **Room booking:** shows the nightly rate and the stay total in UZS (rate × nights), or "Ask reception for the rate".
- **Spa booking:** shows the price of the exact duration chosen.
- **Offers:** early-booking (15 days, −10 %) and longer-stay (3+ nights, −15 %) are **not applied automatically**.
  - The offer cards on the home and rooms pages now say reception confirms the discount by hand, and to mention it in the booking requests or call.
  - When the dates qualify, the review names the offer and says the same.
  - The total shown does not include the discount.

### Language switch keeps the booking
- **What is kept** when switching RU ↔ EN ↔ UZ: the step, dates, guests, room or treatment, duration, time slot, contact details and the "rules read" tick.
- **Where it is stored:** only in this browser tab's session storage.
  - It is cleared after a confirmed booking and when the tab is closed.
  - It is never put in the URL and never in local (persistent) storage.
  - The site has no analytics or tracking scripts (checked: no Metrika, Google Analytics/Tag Manager, Hotjar or Clarity in `src/` or `assets/js/`).
- **On arrival:** availability is checked again. If the room or time was taken meanwhile, the valid entries stay and the guest is told what to replace.

### Exact change deadline (Fergana time)
- **The rules:**
  - Room: check-in time (14:00) minus 24 h.
  - Spa: start time minus 3 h.
  - Both come from the configured settings.
- **Where it shows:** the exact date and time appear on the review, confirmation and "My booking" pages.
- **If the deadline has already passed:** the guest is told before confirming that changes go through reception, with a "Call reception" button.

### Groups, durations, step summaries
- **Room size:** "Each room takes up to 2 guests" is shown next to the guest selector.
- **3+ guests:** the group phone contact appears at once, and the one-room online booking is not offered.
- **Too full vs too small:** sold-out ("Fully booked for these dates") is shown separately from "Does not fit N".
- **Nothing free:** a "Choose other dates" button. On the spa side: "Next day" and "Another treatment".
- **Spa treatment list:**
  - Grouped by the spa-menu categories, one line per treatment.
  - "Classic massage with cream" and "Wellness massage" ask the guest to choose 1 h or 1 h 30 min. Nothing is pre-chosen.
  - The exact variant goes to slots, review, booking and the spa calendar.
- **Step summaries:** every middle step shows a compact summary with an "Edit" button that keeps later entries. The full review and the explicit confirmation stay.

### Phone layout and accessibility
- **Home page on phones:** the bottom booking bar hides while the hero booking buttons are visible and appears after them.
- **Step label on phones:** "Шаг 2 из 4 · Номер" / "Step 2 of 4 · Room".
- **Fields clear of fixed bars:** focused fields keep a margin below the header and above the keyboard/bottom area.
- **Header and keyboard:** the header slides back into view when it holds keyboard focus (it used to stay hidden off screen).
- **Named controls:**
  - Menu button: "Open menu" / "Close menu", plus its expanded state.
  - Header phone button: "Call the hotel: +998 …".
  - Room photo thumbnails: "Show photo 2 of 5", plus their selected state.
- **Gallery:** home-page photo strip links open that exact photo in the gallery (`gallery.html#img=…`). Escape closes it and focus returns to the photo. The gallery filter is unchanged.
- **Video:** the home video no longer autoplays when the visitor asks for reduced motion (the poster stays).
- **Uzbek dates:** Chrome has no Uzbek month names and printed dates like "2026 M12 30". The site now spells them out itself, for example "Pa, 3-dekabr 2026-yil" and "2-dekabr, 14:00".
  - This covers the booking steps, the deadlines, "My booking", seasons and closures.
  - This bug was older than this release.

### Pools, gym, address
- **Access line:** pools and gym show an "Access" line plus a "Call reception" link next to the hours.
- **Access rules hidden until confirmed:** rules (hotel guests only, included or paid, session rules) are hidden until the manager ticks **«Правила доступа проверены — показывать на сайте»** for that place.
  - The server enforces this; until then the site says "ask reception".
- **Closures:** whole-day closures in the next 30 days are listed by date (never the reason).
- **Out of season:** a seasonal place (the outdoor pool) shows "closed until the season starts" instead of its daily hours.
- **Map:** the map link and embed now search for the street address (Dodxox 2A, Fergana) instead of the hotel name only.

### Room photos for online booking (staff panel)
- **No file paths any more:** in «Тексты и цены на сайте» → a room → «Загрузить/Заменить фото…», the manager picks a photo from the computer or phone.
- **Confirmation:** the current and the new photo are shown side by side with «Да, заменить фото» / «Отмена». Only after «Да» is the file uploaded.
- **Publishing:** the photo goes into the draft. Guests see it only after «Опубликовать».
- **Safety:**
  - Managers only (reception, spa staff and the public are refused).
  - JPEG, PNG or WebP, checked from the file itself (a renamed PDF is refused). Up to 8 MB.
  - The file is stored once under a name made from its content, so an existing picture is never overwritten. Every upload goes into the change log.
- **Limits:**
  - The photo is used in the online booking room cards. The photos on the "Rooms" page are still part of the page itself.
  - Uploaded photos are not resized: large phone photos make the booking page slower.

### Updates reach browsers at once
- **Version tags:** `tools/build.py` adds a version tag to every link to our own CSS and JS (`booking.js?v=<content hash>`), including the staff panel page.
- **Why:** browsers keep these files for an hour. Before, a returning visitor could get the new page with the old script or styles. Now every change gets a new address, so a normal reload is enough.

### Server
- **Database change:** migration `003_facility_rules.sql` adds `rules_confirmed` (off by default).
- **Defaults:** new places created in the staff panel also start unconfirmed.
- **Public catalog:** now returns `rules` (only when confirmed) and `closures` for each place.

## Tests run

| Test | Result |
|---|---|
| `python tools/build.py` | 36 pages built, all links OK, no placeholders |
| `python server/test_api.py` | 22/22 pass (two new tests, listed below) |
| `node tools/e2e.mjs` | **124/124 pass** (sections 1–7, incl. a size check on booking icons) |
| `node tools/day-check.mjs` at 1280×720, 1366×768, 1440×900, 1920×1080 | GREEN |
| `node tools/hero-check.mjs` at 390 (phone), 1100, 1366, 1440, 1920 | GREEN |

**New API tests:**
- 8 simultaneous requests for the last stone-therapy slot give exactly one booking.
- A retry with the same key returns the same booking and one staff record.
- Access rules stay hidden until confirmed; spa staff cannot confirm them; closures show without the reason.

**New browser checks (section 7 of `tools/e2e.mjs`):**
- RU→EN→UZ on a partial room booking (Review step) and a partial spa booking (Contacts step).
- The browser's Back button, the in-page Back button and Edit all work, and nothing personal appears in the URL or local storage.
- A suite taken by someone else during a language switch: the guest is sent back to Room with an explanation, and the name is kept.
- Same exact deadline on review, confirmation and "My booking".
- A booking outside the deadline: the review, confirmation and "My booking" all say changes go through reception, with a call button.
- Unknown rate vs a fictitious test rate (950 000 UZS × 2 nights).
- Group of 3, sold-out suite, fully booked dates.
- 90 minutes (cream massage) and 60 minutes (wellness massage) booked through the pages and stored as those exact variants. The 90-minute one appears once in the spa calendar.
- Phone step label, phone bottom bar, menu button names, thumbnail names, gallery deep link.
- A scan of 12 pages (including "My booking" and contacts) × 3 languages at 390 px and 1366 px for unnamed controls, placeholders and zero prices.
- Reduced motion: the home video stays still with its poster.
- All videos blocked: the poster stays and the booking button still works.

**Staff handoff (section 6, re-run):**
- A booking for two needs only the booker's details.
- Reception registers both occupants on one stay with separate sample passport images.
- A single-occupancy stay is complete with one person.
- Spa reception assigns a procedure to the companion from the in-house list without retyping.
- Passports are refused to spa staff (403) and the public (401).

## Facts the manager must enter or confirm (staff panel)
1. **Prices:** each room type and each treatment (both 60 and 90 min for the two massages). Until then the site says "Ask reception for the rate".
2. **Opening hours:** spa, indoor pool, outdoor pool, gym, sauna, breakfast, lunch, dinner.
3. **Outdoor pool season dates.**
4. **Access rules** for the indoor pool, outdoor pool, gym and sauna (hotel guests only? included in the stay? booked sessions?). Then tick «Правила доступа проверены».
5. **Planned closures** (as whole days) if any.
6. **Room sizes and the conference hall capacity:** give verified figures so they can be added back to the pages.
7. **The offers:** confirm whether the −10 % / −15 % offers are still valid and how reception applies them.
8. **The map:** confirm that "Dodxox 2A, Fergana" puts the pin on the hotel.

## Not verified
- **Real phones:** layout and keyboard behaviour were checked in headless Chrome with phone sizes, not on real iOS/Android devices or with a real screen reader.
- **Uzbek date wording** ("3-dekabr 2026-yil", weekday "Du/Se/Ch/Pa/Ju/Sh/Ya") follows common Latin-script usage but was not checked by a native speaker.
- **Map pin:** the live Google Maps result for the new address search was not opened.
- **Uzbek wording:** written by me and not reviewed by a native speaker.
- **Phone loading:** measured locally (`node tools/phone-load.mjs`: phone screen, "slow 4G" 1.6 Mbit/s with 150 ms delay, CPU 4× slower, empty cache). Real networks will differ. No asset changes were made.

## Phone loading (measured, before any asset change)

| Page | Largest paint | Page ready (DOM) | Fully loaded | Requests | Total KB | of which images |
|---|---|---|---|---|---|---|
| index | 2.2 s | 4.4 s | 11.6 s | 37 | 2043 | 1713 |
| rooms | 2.1 s | 5.1 s | 11.4 s | 37 | 2123 | 1796 |
| spa | 2.0 s | 5.8 s | 9.5 s | 29 | 1744 | 1400 |
| pools | 3.0 s | 3.6 s | 6.7 s | 24 | 1228 | 913 |
| book-room | 1.6 s | 2.9 s | 6.1 s | 23 | 994 | 630 |
| book-spa | 1.8 s | 3.2 s | 6.4 s | 23 | 994 | 630 |

**What the numbers say:**
- **First paint:** the main picture appears in about 2 s on most pages. The pools page is slowest at 3.0 s.
- **Booking controls:** usable on every page once it is ready.
- **Where the bytes go:** images are 70–85 % of the bytes. If speed needs work, start with the photos on the home, rooms and spa pages (smaller phone versions, later loading below the first screen).
- **Hero video:** not counted. It streams after the page has loaded.

## New photos (30 December 2026)

- **What changed:** the photos on all pages, in the menu, in online booking and in link previews come from the new professional shoot. The originals are not in the project.
- **Room categories were mixed up before:** the old "Deluxe King" pictures showed the Suite and the old "Suite" pictures showed the Apartments. Photos now follow the hotel's own folder names. The King and Suite descriptions were rewritten to match in RU, EN and UZ. **The hotel should confirm this wording.**
- **Apartments:** shown in the gallery and in the bathroom section only. They cannot be booked online: there is no price or room count for them yet.
- **Databases:** `data/demo.db` and `data/share.db` got the new room photos and texts. Copies from before: `data/*-before-photos.db`.
- **Old pictures:** the ones no longer used are still in `assets/img/`.
- **Fixed on the way:** picture groups cut off at the right edge on phones, buttons stuck to the text above, the map card cut by the arch, one gallery photo that opened small, and nine menu pictures that every page downloaded even on phones.
- **Phone loading after the change** (same test as the table above): fully loaded in 10.5 s home, 4.1 s rooms, 5.6 s spa, 3.9 s pools, 2.5 s both booking pages. Total KB: 1797, 714, 1015, 681, 368. Phones with very sharp screens take larger pictures (rooms about 0.9 MB at the start, 2 MB after scrolling to the end).

## Phone taps and the online demo (30 December 2026)
- **Taps:** the blue Android tap box is gone, hover effects now work for a mouse only, and a finger gets a short press effect. The chosen room thumbnail is no longer cut and moves into view.
- **Photos:** no strip of background shows under the wide photos and the "next page" photo while scrolling. The opened photo has a solid dark backdrop.
- **Headings (Russian):** short words such as "с" no longer hang at the end of a line (`keep_short_words` in `tools/build.py`).
- **Online demo:** `python tools/deploy_aws.py` publishes a copy with made-up data, a "demo" label and no search indexing. It needs `aws login`. The staff passwords of the demo stay in `data/`.
- **Not checked:** iPhone and Safari. Taps were tested in Chrome with an emulated finger.
