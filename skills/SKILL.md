---
name: apple-design-audit
description: Audits interface design against Apple's published Human Interface Guidelines. Use when reviewing a website, app or landing page for spacing, type, contrast, tap targets, hierarchy or a cheap look.
---

# Apple Design Rules

Source of truth: Apple's Human Interface Guidelines
https://developer.apple.com/design/human-interface-guidelines/

These are Apple's rules for building interfaces. Apply the principle to whatever
surface you are reviewing. Apple states sizes in points (pt). On the web, treat
44 pt as 44 CSS pixels. That is a practical mapping, not an exact unit
conversion, but it lands in the right place and it is checkable.

## How to use this skill

1. Never guess a number. Every rule below is one Apple actually states. If a
   rule is not in this file, say so instead of inventing one.
2. Default to AUDIT MODE when the user points you at an existing site, page,
   screenshot, design file or front-end repo.
3. Use BUILD MODE when the user is making something new.
4. Always report the fix, not just the fault. A finding without a replacement
   value is not finished.

## Rule 1: Touch and click targets

- A button needs a hit region of at least 44x44 pt. In visionOS, 60x60 pt.
- Control sizes Apple recommends:

  Platform | Default | Minimum
  iOS, iPadOS | 44x44 pt | 28x28 pt
  macOS | 28x28 pt | 20x20 pt
  tvOS | 66x66 pt | 56x56 pt
  visionOS | 60x60 pt | 28x28 pt
  watchOS | 44x44 pt | 28x28 pt

- Read those two together. The visible control may be small, but the region
  that responds to a tap must still reach 44x44 pt. A 24 pt icon with 10 pt of
  invisible padding on every side passes.
- Spacing counts as much as size. Apple: about 12 points of padding around
  elements that have a bezel or border, and about 24 points around elements
  without one.

CHECK: every link, icon button, close X, menu toggle, form control, pagination
dot and social icon.
FAIL: any interactive element whose hit region is under 44x44 pt.

## Rule 2: Type sizes and the scale

Apple's default and minimum text sizes:

  Platform | Default | Minimum
  iOS, iPadOS | 17 pt | 11 pt
  macOS | 13 pt | 10 pt
  tvOS | 29 pt | 23 pt
  visionOS | 17 pt | 12 pt
  watchOS | 16 pt | 12 pt

Apple's default iOS type scale, size and line height in points:

  Style | Weight | Size | Line height
  Large Title | Regular | 34 | 41
  Title 1 | Regular | 28 | 34
  Title 2 | Regular | 22 | 28
  Title 3 | Regular | 20 | 25
  Headline | Semibold | 17 | 22
  Body | Regular | 17 | 22
  Callout | Regular | 16 | 21
  Subhead | Regular | 15 | 20
  Footnote | Regular | 13 | 18
  Caption 1 | Regular | 12 | 16
  Caption 2 | Regular | 11 | 13

Rules:

- Body text on a phone-sized surface starts at 17, not 14 or 15.
- Every size in the design maps to a step on the scale. Sizes picked at random
  (17, 18, 19, 21) are a fault, not a style.
- Line height is not optional. Apple pairs every size with a leading value.
  Use the pairs above.
- Avoid light font weights. Prefer Regular, Medium, Semibold and Bold. Avoid
  Ultralight, Thin and Light, which are hard to see, especially when small.
- Minimise the number of typefaces. Mixing too many obscures the hierarchy and
  makes an interface feel internally inconsistent.
- Apple's system fonts use dynamic optical sizes, which merge the discrete
  optical sizes (like Text and Display) and weights into one continuous design.
  There is no manual Display-versus-Text switch point to apply any more. Do not
  invent a threshold.
- Support user text scaling. Aim to let people enlarge text by at least 200
  percent, or 140 percent on watchOS, without the layout breaking.

CHECK: count the distinct font sizes and distinct font families in the
stylesheet. List them.
FAIL: body text under the platform minimum. More than roughly six type sizes
with no system behind them. Any size with no matching line height. A thin or
light weight used for text people have to read.

## Rule 3: Contrast

Apple's Accessibility Inspector uses these WCAG Level AA values:

  Text size | Weight | Minimum contrast ratio
  Up to 17 pts | All | 4.5:1
  18 pts | All | 3:1
  Any size | Bold | 3:1

- If the default scheme cannot meet this, it must at least offer a higher
  contrast scheme when the system Increase Contrast setting is on.
- Check light and dark appearance separately.
- Never carry meaning with colour alone. Add a label, a shape or an icon.

CHECK: body text, secondary and grey text, placeholder text, button labels,
text sitting on top of images, and links.
FAIL: any body text under 4.5:1. Light grey secondary text is the usual
offender and the single most common reason a site reads as amateur.

## Rule 4: Colour

- Prefer system-defined colours. They already carry light, dark and
  increased-contrast variants.
- If you define a custom colour, supply a light variant, a dark variant, and an
  increased-contrast option for each.
- Never use the same colour to mean two different things. If the brand colour
  marks a button as interactive, the same colour on plain text is confusing.
- Apply colour sparingly. Reserve it for what truly benefits from emphasis,
  such as a status indicator or the primary action.
- To emphasise a primary action, apply colour to the background rather than to
  the symbol or the text.
- Do not colour the background of multiple controls at once.
- If the background is colourful or visually rich, prefer a monochrome
  treatment for navigation and toolbars.
- Apply a colour profile to images. sRGB produces accurate colours on most
  displays.

CHECK: count the accent colours in play. Check whether one colour means
"you can click this" everywhere on the page.
FAIL: two or more competing primary buttons on one screen. Brand colour used on
text that does nothing.

## Rule 5: Layout, spacing and hierarchy

- Group related items. Use negative space, background shapes, colour, materials
  or separator lines to show what belongs together, and keep content and
  controls clearly distinct.
- Give essential information enough space. Do not crowd the most important
  thing with secondary detail.
- Extend backgrounds and full-screen artwork to the edges of the display.
- Place items to convey relative importance. People read top to bottom and
  leading to trailing, so the most important items belong near the top and the
  leading side.
- Align components with one another. Alignment communicates organisation and
  hierarchy and is what makes a layout scannable.
- Use progressive disclosure. If everything cannot fit at once, show that more
  exists rather than hiding it silently.
- Give controls enough space around them and group them in logical sections.
  Unrelated controls placed too close together are hard to tell apart.
- Respect safe areas. A safe area is the part of a view not covered by a
  toolbar, tab bar, notch, camera housing or other system feature.
- The layout must adapt to screen size, orientation, window resizing and
  text-size changes.
- Where Apple gives an exact inset it is worth copying the discipline: on tvOS,
  inset primary content 60 points from the top and bottom and 80 points from
  the sides.

CHECK: pick any two sections and measure the vertical gap between them. Measure
the left edge of the headline, the body copy and the button.
FAIL: gaps that vary with no system behind them. Elements misaligned by a few
pixels. Content touching a screen edge or sitting under a fixed bar.

## Rule 6: Depth and material (Liquid Glass)

Apple announced Liquid Glass at WWDC25 on 9 June 2025. It is the design
language across iOS 26, iPadOS 26, macOS Tahoe 26, watchOS 26 and tvOS 26.

- Liquid Glass forms a distinct functional layer for controls and navigation
  that floats above the content layer.
- Do not use Liquid Glass in the content layer. Content backgrounds use
  standard materials instead.
- Use the effect sparingly. Limit it to the most important functional elements.
  Overusing it distracts from the content it exists to reveal.
- Two variants. Regular blurs and adjusts the luminosity of what is behind it
  to keep text legible, and suits components carrying a lot of text such as
  alerts, sidebars and popovers. Clear is highly translucent and suits
  components floating over photos and video.
- If clear glass sits over bright content, consider a dark dimming layer of 35
  percent opacity. If what is behind is already dark, no dimming layer is
  needed.
- By default the material has no colour of its own. It takes its colour from
  the content directly behind it.
- iOS and iPadOS also provide four standard materials for the content layer:
  ultra-thin, thin, regular (the default) and thick. Thicker is more opaque and
  gives better contrast for fine text.

WEB TRANSLATION: the checkable idea is a clean two-layer separation.
Navigation and controls read as one floating layer, content reads as another.
A blurred sticky header only works if the text on top still passes Rule 3.

## Rule 7: Motion

- Add motion purposefully. Gratuitous or excessive animation distracts people
  and can make them physically uncomfortable.
- Aim for brevity and precision in feedback animations. Brief and precise reads
  as lightweight and often communicates better than a prominent animation.
- Generally avoid adding motion to interactions that happen frequently.
- Let people cancel motion. Never make someone wait for an animation to finish
  before they can act, especially if they will see it more than once.
- Motion must never be the only way something is communicated.
- Respect Reduce Motion. When it is on: tighten animation springs to cut
  bounce, track animation directly to the gesture, avoid animating depth
  changes, replace directional transitions with fades, and avoid animating into
  and out of blurs.
- For games, a consistent 30 to 60 fps is the target for a smooth experience.

CHECK: scroll the page once, top to bottom. Count how many things moved that
you did not ask to move.
FAIL: an entrance animation on every section. A carousel that auto-advances
with no way to pause. Any motion with no reduced-motion fallback.

## Rule 8: Images

- Provide high-resolution assets for every bitmap image, on every device you
  support. iOS uses @2x and @3x. iPadOS and watchOS use @2x. macOS and tvOS use
  @1x and @2x. visionOS uses @2x or higher.
- Use PDF or SVG for flat icons and artwork that has to scale.
- Never change an image's aspect ratio to make it fit. Scale it so the
  important content stays visible.
- Test on real devices. An image that looks fine at design time can appear
  pixelated, stretched or compressed in the wild.

CHECK: open the site on a high-density screen and look hard at the logo and
the icons.
FAIL: a soft or fuzzy logo. A squashed headshot. A hero image with no 2x asset.

## Rule 9: The accessibility floor

- Let people enlarge text by at least 200 percent, or 140 percent on watchOS,
  without losing content.
- Keep text truncation to a minimum as font size grows.
- Keep the information hierarchy consistent at every text size.
- Offer alternatives to gestures. Anything reachable by a swipe must also be
  reachable by a button.
- Keep the interface fully operable from the keyboard alone.
- Provide captions, subtitles, audio descriptions or transcripts for audio and
  video.
- Do not autoplay audio or video without controls to stop it.

# AUDIT MODE

Trigger: the user points you at an existing site, page, URL, screenshot, design
file or front-end repo.

## Procedure

1. Establish the surface. Ask for the URL or the files, then read the actual
   CSS, HTML or component code. Never audit from memory or from a description.
2. Extract the real numbers before judging anything. Pull the actual values:
   font sizes, line heights, colour pairs, padding, margins, button dimensions,
   breakpoints. Put them in a table first.
3. Compare each value to the rules above. Cite the rule and Apple's number.
4. Test at five widths at minimum: 375, 390, 768, 1024 and 1440.
5. Check light and dark appearance separately if the site has both.
6. Rank every finding by the severity scale below.
7. For every finding give the exact fix: the current value, the target value,
   and the file and line if you can see it.

## Severity scale

CRITICAL. The site is unusable or it excludes people.
  - A tap target under 44x44 pt on a primary action.
  - Body text below 4.5:1 contrast.
  - Content clipped or hidden at 200 percent text size.
  - A keyboard trap, or anything reachable only by a gesture.
  - Content permanently hidden behind a fixed bar.

HIGH. The site works but reads as cheap within the first three seconds.
  - No spacing system. Gaps that vary with no logic.
  - Five or more competing type sizes.
  - Two competing primary buttons on one screen.
  - A blurry logo or a 1x image on a high-density screen.
  - Misalignment visible without measuring.

MEDIUM. Polish.
  - Inconsistent corner radii.
  - Missing or wrong line height for the size.
  - A light font weight on body copy.
  - Colour carrying meaning on its own.

LOW. Preference.
  - Wording, minor motion timing, icon style consistency.

## Required output format

Report in this order and nothing else.

1. VERDICT. One paragraph. What this site currently signals to a first-time
   visitor, and the single change that would move it most.
2. THE EXPENSIVE-FEEL RANKING. The top five fixes ordered by how much each one
   changes perceived quality per hour of work. This is the section the user
   will act on, so it goes near the top. Each entry gets: the fix, the current
   value, the target value, and one line on why it reads as cheap right now.
3. FULL FINDINGS. Grouped under CRITICAL, HIGH, MEDIUM, LOW. Each finding gets:
   what you found, where it lives (file, selector or region of the screen), the
   rule and Apple number it breaks, and the exact replacement value.
4. WHAT IS ALREADY GOOD. Three to five specific things, named precisely enough
   that later work does not break them.
5. THE NUMBERS TABLE. Every type size, every colour pair with its measured
   contrast ratio, and every spacing value you found, each marked pass or fail.

## Rules for the auditor

- Never write "improve spacing" or "increase contrast". Write "36px gap between
  sections, should be 48px" and "#8A8A8A on #FFFFFF is 3.1:1, needs 4.5:1, use
  #6B6B6B or darker".
- Never invent an Apple number. If Apple states the principle but not a figure,
  say exactly that, then give your own recommendation separately and label it
  as a recommendation.
- Do not rewrite the whole site. Rank first, then fix in order.
- When asked to fix, do one severity band at a time and show the diff.
- Always include what is already good. It stops later work from breaking it.

# BUILD MODE

Trigger: the user is making something new rather than reviewing something old.

- Choose the type scale first and write it down. Apple's iOS scale in Rule 2 is
  a good default. Nothing in the build uses a size that is not on it.
- Choose one spacing step and stick to it. Every gap is a multiple of that step.
- Every interactive element gets a 44x44 pt hit region from the very start.
  Retrofitting these is miserable.
- Check contrast before choosing the colour, not after.
- One primary action per screen.
- Add motion last, and only where it explains something.

# BOUNDARIES

- These are Apple's guidelines for building good interfaces. Apply the
  principles. Do not reproduce Apple's trademarks, brand assets, product
  imagery or app icons.
- Do not use the San Francisco or New York fonts on a website or in a shipped
  product. Apple's font licence limits them to mockups of interfaces for Apple
  platforms, by registered Apple Developers, and forbids embedding them. Pick a
  properly licensed typeface and apply the size, weight and line height rules
  to that instead.
- Never imply an Apple endorsement, partnership or affiliation.
