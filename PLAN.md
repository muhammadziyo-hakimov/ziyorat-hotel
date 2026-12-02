# Ziyorat Luxury — Website Plan (v2)

## What changed from v1 (owner feedback)
1. Some photos did not appear (restaurant, gym, pools). Cause: the reveal animation hid them with a clip-path, and the scroll detector never revealed them. Fix: content is visible by default; animations only run once the animation library has loaded, and they never hide the element that triggers them.
2. Hero video was low quality (1276×718). It is removed everywhere. The new hero uses the two **4K** spa videos, recut into a slow cinematic montage (60 fps source → smooth slow motion).
3. One long page → **separate pages for each facility**, in three languages (RU main, EN, UZ).
4. Plain look → traditional Uzbek ornament system, richer layouts, real animation library, interactions.

## Pages (×3 languages: `/`, `/en/`, `/uz/`)
| Page | File | Hero media |
|---|---|---|
| Home | index.html | 4K montage video inside a carved portal, opening gates intro |
| Rooms & suites | rooms.html | room photos (enhanced) |
| Spa & hammam | spa.html | 4K hammam video |
| Pools | pools.html | 4K indoor pool video |
| Restaurant | dining.html | breakfast photos, 4K vitamin bar |
| Conference hall | conference.html | conference video |
| Gym | gym.html | 4K gym footage |
| Gallery | gallery.html | photo + video grid with filters and full-screen view |
| Contacts | contacts.html | map, phone, Instagram, live local time & weather |

## Design direction: "The Gate of the Valley"
- **Colours:** deep green `#13241B`/`#1C3328`, brass gold `#A8843F` / `#D2B677`, ivory `#F1EDE3`, stone `#E5DFD1`, one small accent of pomegranate red `#8C2F2B` (the pomegranate is a classic suzani motif).
- **Type:** Prata (display serif), Onest (body). Both support Cyrillic and Uzbek Latin.
- **Ornament system (hand-made SVG):** pointed arch (from the hotel's own hammam niches), 8-point *khatam* star and girih lattice, islimi vine dividers, suzani medallion, Margilan ikat band, carved-gate panels.
- **Signature moments:** carved wooden gates swing open on first visit; hero video sits inside an ornamented portal; page changes use a star wipe.

## Motion & interaction (GSAP + ScrollTrigger + Lenis smooth scroll, stored locally)
- Line-by-line heading reveals, image curtain reveals, parallax, ornament lines that draw themselves.
- Home: facility list where the photo follows the cursor; "A day at Ziyorat" pinned horizontal story with the sun moving along an arch; live Fergana time + weather chip.
- Spa: "Hammam or sauna?" interactive comparison (real temperatures from the hotel's own posters); spa menu tabs.
- Rooms: galleries with thumbnails, full-screen viewer, amenity icons.
- Magnetic buttons, custom cursor, full-screen menu with image previews, scroll progress, back-to-top star.
- Everything respects "reduce motion" and works without JavaScript (content never hidden by default).

## Media pipeline
- 4K videos → recut, cropped (yellow watermark removed), 1920×1080 desktop + 1080×1920 mobile versions, seamless loops.
- 4K video stills → large, sharp images for spa/pool/gym/hammam.
- Phone photos (720×1280, Telegram-compressed) → denoise, 1.5× upscale, sharpening, one consistent warm colour grade. Shown at sizes that suit their resolution.
- AI upscaling / AI-generated media: not used (costs paid credits — needs owner's OK).

## Build
- `src/` holds page templates with all three languages side by side: `[[Русский || English || Oʻzbek]]`.
- `python tools/build.py` writes the 27 static HTML pages and checks that no translation is missing.

## Placeholders to fill later
- Room and spa prices (`000 000`), room sizes (`__ м²`), conference capacity (`__`), opening hours (`__:__`).
