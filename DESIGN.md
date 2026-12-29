---
name: DubSync Studio
description: Calm, low-strain midnight mastering desk for prosody-preserving AI video dubbing.
colors:
  studio-void: "#101223"
  console-topbar: "#121428"
  surface-panel: "#16182d"
  surface-inset: "#1c1f38"
  surface-elevated: "#232746"
  ink-primary: "#e4e6f2"
  ink-secondary: "#b8bcd4"
  ink-mute: "#8e93b8"
  ink-on-accent: "#131313"
  cue-orange: "#e96c2f"
  cue-orange-hover: "#f27a3f"
  signal-amber: "#ffb053"
  signal-indigo: "#8196f8"
  signal-indigo-deep: "#3133a3"
  status-ok: "#6fd39c"
  status-alert: "#ff8a80"
typography:
  headline:
    fontFamily: "Figtree, system-ui, sans-serif"
    fontSize: "1.25rem"
    fontWeight: 600
    lineHeight: 1.25
    letterSpacing: "-0.02em"
  title:
    fontFamily: "Figtree, system-ui, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 600
    lineHeight: 1.35
    letterSpacing: "-0.01em"
  body:
    fontFamily: "Figtree, system-ui, sans-serif"
    fontSize: "0.9375rem"
    fontWeight: 400
    lineHeight: 1.5
    letterSpacing: "0em"
  label:
    fontFamily: "Figtree, system-ui, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 500
    lineHeight: 1.3
    letterSpacing: "0.01em"
  numeric:
    fontFamily: "JetBrains Mono, ui-monospace, SFMono-Regular, Menlo, monospace"
    fontSize: "0.6875rem"
    fontWeight: 500
    lineHeight: 1.2
    letterSpacing: "-0.01em"
rounded:
  badge: "6px"
  control: "8px"
  card: "12px"
  modal: "14px"
  pill: "9999px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  xl: "24px"
components:
  button-primary:
    backgroundColor: "{colors.cue-orange}"
    textColor: "{colors.ink-on-accent}"
    rounded: "{rounded.control}"
    padding: "6px 14px"
  button-primary-hover:
    backgroundColor: "{colors.cue-orange-hover}"
  button-secondary:
    backgroundColor: "{colors.surface-inset}"
    textColor: "{colors.ink-secondary}"
    rounded: "{rounded.control}"
    padding: "6px 12px"
  button-ghost:
    backgroundColor: "transparent"
    textColor: "{colors.ink-secondary}"
    rounded: "{rounded.control}"
    padding: "6px 12px"
  panel-card:
    backgroundColor: "{colors.surface-panel}"
    textColor: "{colors.ink-primary}"
    rounded: "{rounded.card}"
    padding: "14px 16px"
  panel-inset:
    backgroundColor: "{colors.surface-inset}"
    textColor: "{colors.ink-primary}"
    rounded: "{rounded.control}"
    padding: "8px 12px"
  select-trigger:
    backgroundColor: "{colors.surface-inset}"
    textColor: "{colors.ink-primary}"
    rounded: "{rounded.control}"
    padding: "0 12px"
---

# Design System: DubSync Studio

## Overview

**Creative North Star: "The Night Mastering Desk"**

DubSync Studio is built for focused, extended audio-video dubbing sessions in dim rooms. Instead of pitch-black glare or loud neon chrome, it layers calm midnight-indigo surfaces separated by quiet translucent hairlines (`rgba(180, 183, 214, 0.11)`). Color is reserved for real state and audio cues: warm cue orange marks primary actions and live dubbing activity, amber highlights expressive prosody or warnings, mint confirms clean/ready states, periwinkle-indigo carries structural controls and keyboard focus, and soft coral flags errors or overflows.

Every number that shifts — timecodes, peak dBFS, progress percentages, character counts, API credit tallies, and model counts — uses tabular monospace numerals so lines never jitter during playback or polling.

**Key Characteristics:**
- Softened midnight-indigo tonal surfaces (`#101223` → `#16182d` → `#1c1f38` → `#232746`) instead of pure black.
- Hairline translucent borders rather than heavy drop shadows or hard offset outlines.
- High-contrast functional legibility: muted text `#8e93b8` clears WCAG AA (≥ 4.84:1) on every elevated surface; dark `#131313` ink on orange primary buttons clears 5.88:1.
- Tabular `JetBrains Mono` strictly for data, measurements, codes, and timecodes — never as decorative costume.
- Purposeful, interruptible motion paired with an intentional `prefers-reduced-motion` fallback that keeps state feedback intact.

## Colors

A low-strain midnight-indigo neutral ramp paired with disciplined audio-console signal colors.

### Primary
- **Cue Orange** (#e96c2f): Primary CTAs (`Auto-Dub`, `Re-Dub Line`, `Download Video`), active playhead/seek bar fill, live progress fill, and active segment border cue. Hover brightens to **Cue Orange Hover** (#f27a3f).
- **Signal Amber** (#ffb053): Expressive prosody metadata, emotion/sound tag accents, warnings (CPU-only fallback, timing gaps, stale exports), and active secondary highlights.

### Secondary
- **Signal Indigo** (#8196f8): Keyboard focus rings (`2px solid #8196f8`), language/original-track indicators, informational chips, and interactive links. Deep variant **Signal Indigo Deep** (#3133a3) serves hover/active accents.

### Neutral
- **Studio Void** (#101223): App canvas, video stage backing, and deep inset form wells.
- **Console Topbar** (#121428): Sticky header, sidebar rail, expanded mastering wells, modal headers/footers, and site footer.
- **Surface Panel** (#16182d): Primary card surface (`.studio-card`) for player, timeline, config bar, and modals.
- **Surface Inset** (#1c1f38): Secondary button fills, dropdown triggers, inset stat boxes, and active sidebar tabs.
- **Surface Elevated** (#232746): Hover states, active segmented-control pills, and active timeline rows.
- **Ink Primary** (#e4e6f2): Headings, transcript copy, active labels, and primary values.
- **Ink Secondary** (#b8bcd4): Secondary button labels, table values, and supporting metadata.
- **Ink Mute** (#8e93b8): Field labels, placeholders, helper captions, and inactive controls (≥ 4.84:1 on `#232746`, ≥ 6.19:1 on `#101223`).
- **Ink on Accent** (#131313): Crisp dark foreground on solid Cue Orange, Signal Amber, Mint, and Coral buttons/badges.

### Semantic
- **Status OK** (#6fd39c): Completed clips, Exact Clean Voice active state, synced segments, dry-run/safe indicator, and AI stem toggle ON.
- **Status Alert** (#ff8a80): Errors, silent audio alerts, timing overflow warnings, and destructive delete actions.

### Named Rules
**The Quiet Console Rule.** Surfaces stay in the midnight-indigo ramp (`#101223`–`#232746`); bright signal colors appear only on active state, actionable CTAs, focus rings, and real QA status.

**The Dark-Ink-on-Orange Rule.** Solid Cue Orange (`#e96c2f`) controls always pair with dark `#131313` text (5.88:1 AA), never pure white (3.16:1).

## Typography

**Body & UI Font:** `Figtree` (400, 500, 600, 700; fallback `system-ui, sans-serif`).
**Numeric & Code Font:** `JetBrains Mono` (400, 500, 600; fallback `ui-monospace, SFMono-Regular, Menlo, monospace`) via `.font-mono-num` with `font-variant-numeric: tabular-nums`.

### Hierarchy
- **Headline** (600, 20–32px, line-height 1.15–1.25, tracking -0.02em, `text-wrap: balance`): Page titles, library heading, empty-state headers.
- **Title** (600, 14–15px, line-height 1.35): Panel headings, toolbar clip title, card headings.
- **Body** (400–500, 14–15px, line-height 1.5–1.6, `text-wrap: pretty`): Segment transcript lines, helper explanations, and dialog prose.
- **Label** (500–600, 11–12px, line-height 1.3): Form field labels, segmented control tabs, buttons, and status chips. Functional UI text never drops below `11px`; body captions stay at `12px+`.
- **Numeric / Code** (`JetBrains Mono`, 11–13px, tabular): Timecodes, dBFS peaks, sample rates, percentages, language codes, credit counters, and model identifiers.

### Named Rules
**The 11px Floor Rule.** Interactive and functional labels never render below `11px`; descriptive captions render at `12px` or larger.

## Layout

- **App shell:** Full-width sticky `TopBar` (`#121428/95`, subtle blur; measures `--topbar-h` via `ResizeObserver`) above a responsive flex split with collapsible vertical `ProjectTabBar` sidebar (`244px` expanded / `58px` collapsed on `md+`, horizontal strip option in Settings, mobile drawer below `md`).
- **Themes:** Default **Night Mastering Desk** (`data-theme="dark"`) plus user-selectable **Daylight Mastering Desk** (`data-theme="light"`, matte slate `#eaedf5` canvas / `#ffffff` panels with white active green-switch thumb and dark cinema video stage `#101223`). All token-on-surface pairs clear WCAG AA (≥ 4.5:1) in both themes.
- **Studio Workspace (`App.tsx`):** `max-w-[1600px]` centered container with `px-3 sm:px-5`, top `DubConfigBar`, compact project toolbar (`title`, duration, `SRC → TGT`, `Download Video`, `Speakers`, `Upload another`, delete), and an asymmetric 2-column grid on `lg+` (`minmax(0, 1.06fr) minmax(0, 0.94fr)` with `gap-4`):
  - Left column: `DualVideoPlayer`, `LiveTonePanel`, and collapsible `ContentStudioCard`.
  - Right column: pinned full-height `SegmentTimeline` (`max-h-[65vh]` stacked on mobile/tablet, absolute full-height scrollable pane on `lg+` with auto-scroll to active playhead row).
- **RTL safety:** Icon-adorned inputs use logical utilities (`ps-`/`pe-`/`start-`/`end-`) so icons and text never collide when `dir="rtl"` is active (`ur`, `ks`, `sd`).

## Elevation & Depth

Tonal layering plus hairline translucent borders (`rgba(180, 183, 214, 0.07–0.20)`), with restrained dark ambient shadows only on panels, dropdown portals, and modal dialogs.

### Shadow Vocabulary
- **Panel ambient** (`--shadow-panel`): `0 8px 24px -8px rgba(4, 5, 16, 0.5), inset 0 1px 0 rgba(255, 255, 255, 0.03)` in dark mode; softened slate ambient in light mode — applied to `.studio-card`.
- **Floating menu** (`--shadow-menu`): `0 18px 40px -10px rgba(4, 5, 16, 0.85)` in dark mode; `0 16px 36px -12px rgba(14, 17, 33, 0.22)` in light mode — applied to portaled `PixelSelect` menus and mobile overflow menus.
- **Modal overlay** (`--shadow-modal`): `0 24px 56px -12px rgba(4, 5, 16, 0.72)` in dark mode; `0 24px 56px -14px rgba(14, 17, 33, 0.28)` in light mode over blurred scrim backdrop — applied to `<Modal>`, Step Guide modal, and drawers.

## Shapes

- **Cards & panels:** `12px` radius (`--radius-card`) with `1px` `--border-default` hairline.
- **Buttons, selects & inset wells:** `8px` radius (`--radius-control`).
- **Badges & model tags:** `6px` radius (`rounded-md` / `rounded`).
- **Pills & status toggles:** Full pill (`9999px`) for toggle switches, range tracks, subtitle/status pills, and audio playback indicators.
- **Active indicators:** Use full subtle borders or background shifts on rounded cards; flat table rows and stacked timeline rows may use a `2px` leading accent edge (`border-l-2`).

## Components

- **Buttons (`.studio-btn`, `.studio-btn-primary`, `.studio-btn-secondary`, `.studio-btn-ghost`):** Inline-flex centered controls (`8px` radius, `font-medium`/`font-semibold`, `140ms` color/border transitions). Primary uses Cue Orange + `#131313` ink; secondary uses Surface Inset + hairline border; ghost uses transparent fill + border. Disabled states lower opacity and block interaction cleanly.
- **Inputs & Selects (`.pixel-select`, `PixelSelect`):** Deep `#101223` wells or `#1C1F38` triggers (`h-9` standard / `h-8` compact, `8px` radius) with portaled searchable listbox, model/language badges, keyboard arrows/Enter/Escape navigation, and `focus-visible` indigo ring.
- **Range Sliders (`.studio-range`):** `4px` rounded track (`6px` on hover) with Cue Orange circular thumb (`12px`, `#e4e6f2` ring) for seek, volume, pace, pitch, loudness, EQ match, and ducking.
- **Studio Cards (`.studio-card`, `.studio-card-inset`):** Surface Panel (`12px` radius) and Surface Inset (`8px` radius) containers anchoring the Studio Workspace.
- **Switches (`.studio-switch`, `.studio-switch-lg`, `.seg-switch`):** Unified pill toggle and 2-way/4-way sliding segmented switches with `prefers-reduced-motion` opacity fallback and `#131313` active thumb on Cue Orange (`#ffffff` thumb on green in Daylight light mode).
- **Modals & Drawers (`Modal`, `BetaXRayDrawer`):** `role="dialog"`, `aria-modal="true"`, global Escape stack, `Tab`/`Shift+Tab` focus trap, body scroll lock, initial focus placement, and focus restoration on close.
- **Signature Component — `SegmentTimeline`:** Scannable collapsible transcript rows with index, jump-to timecode, model badge (`PRO`/`FLASH`/`V3`), optional speaker pill (`S1–S4`), QA status icon, quick preview play/pause, inline edit textarea with live char cap, per-segment voice picker, emotion/sound tag controls (`bulbul:v4-pro` only), pace/pitch/loudness sliders, A/B compare trigger, and mini canvas waveform.

## Do's and Don'ts

### Do:
- **Do** reuse `.studio-card`, `.studio-card-inset`, `.studio-btn-*`, `.pixel-select`, `.studio-range`, and `.font-mono-num` tokens instead of inventing one-off surface classes.
- **Do** keep `ink-mute` (`#8e93b8`) or lighter for any readable text on dark surfaces so contrast stays ≥ 4.5:1.
- **Do** use `font-mono-num` (`JetBrains Mono` tabular) for timecodes, dBFS levels, percentages, counts, and model/language codes.
- **Do** provide visible `focus-visible` rings (`#8196f8`), accessible `aria-label`/`aria-pressed`/`aria-expanded` attributes, and safe RTL logical padding (`ps-`/`pe-`/`start-`/`end-`) on icon-adorned inputs.
- **Do** guard every interactive media/API control with clear loading, disabled, empty, and error states.

### Don't:
- **Don't** put white text on `#e96c2f` Cue Orange buttons — use `#131313` ink (5.88:1 AA).
- **Don't** use decorative `animate-pulse` status dots for steady-state indicators.
- **Don't** render functional UI labels below `11px` or descriptive captions below `12px`.
- **Don't** add one-sided `border-l-2` bars onto rounded card containers.
- **Don't** suppress focus outlines without providing an equivalent `focus-visible` ring or `focus-within` container indicator.
