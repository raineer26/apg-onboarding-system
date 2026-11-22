---
version: alpha
name: Alpha Premier Attendance
description: Gold, black and white interface for an RFID attendance kiosk, a live attendance view and an admin console.
colors:
  black: "#090a09"
  surface: "#151613"
  surface-raised: "#1d1c17"
  surface-input: "#0f100e"
  ink: "#f6f2e9"
  muted: "#aaa79e"
  quiet: "#9a968c"
  gold: "#c6a254"
  gold-bright: "#e1c477"
  gold-soft: "#8d753e"
  line: "#3a3426"
  line-bright: "#66532d"
  border: "{colors.line}"
  success: "#98d2a8"
  danger: "#efaa92"
  glass-edge: "rgba(198, 162, 84, .2)"
  scrollbar-thumb: "#3a3426"
  scrollbar-thumb-hover: "#8d753e"
  scrollbar-track: "#0d0e0c"
typography:
  poppins:
    fontFamily: Poppins
  orbitron:
    fontFamily: Orbitron
  fs-12:
    fontSize: 0.75rem
  fs-14:
    fontSize: 0.875rem
  fs-16:
    fontSize: 1rem
  fs-20:
    fontSize: 1.25rem
  fs-28:
    fontSize: 1.75rem
  fs-40:
    fontSize: 2.5rem
  fs-60:
    fontSize: 3.75rem
rounded:
  sm: 4px
  md: 6px
  lg: 8px
components:
  button-primary:
    backgroundColor: "{colors.gold}"
    rounded: "{rounded.md}"
    height: 34px
  button-outline:
    textColor: "{colors.ink}"
    rounded: "{rounded.md}"
    height: 34px
omitted:
  - spacing
---

## Overview

Alpha Premier Attendance is the front-desk RFID time-in system: a kiosk that interns tap, a live attendance view, and an admin console for corrections, payroll, users and backups. The design direction is minimalist and elegant: warm black surfaces, warm white text, gold as the single accent, and soft glass for depth instead of heavy 3D.

## Colors

Use gold as the only accent. Use gold for borders, table headings and section kickers; gold-bright for active states, times, links and focus rings; and gold-soft for quiet outlines.

Reserve danger (a soft coral) for destructive actions, errors and amounts that reduce pay. Use success for completed and active states.

Colour messages by meaning: success in gold with a tick, information in grey, errors in coral.

Set body text in ink on black. Use muted or quiet for secondary text.

## Typography

Use Poppins for all interface text. Use Orbitron only for the brand name, the clock, the kiosk greeting, headings and large times.

Set badges, counts and small times in Poppins with tabular numerals.

Map the size scale by role:
- fs-12: small labels and table text
- fs-14: body
- fs-16: section headings
- fs-20: page titles
- fs-28: large titles
- fs-40 and fs-60: the kiosk greeting

On the kiosk and admin pages, every step above fs-12 shrinks by about 10% so each screen fits a 150% scaled laptop. fs-12 stays the floor.

## Layout

Design first for a 1920×1080 laptop at 150% Windows scaling. Every kiosk state, admin tab and pop-up must fit that window without page scroll.

Put page headers directly on the background, closed by one fading gold hairline instead of an enclosing box.

Keep toolbars to one row: the filters or fields, then the main action, then secondary actions, with any helper text as one quiet line underneath.

Stack panels into a single column on tablets and phones.

## Elevation & Depth

Raise panels with glass: a translucent dark gradient over a backdrop blur, a glass-edge border, a faint top highlight and a deep soft shadow.

Give the gold thumb of switches and tabs a soft vertical gradient and a thin light top line, so it reads as slightly glassy rather than flat or bevelled.

## Shapes

Use rounded.lg for panels and cards, and rounded.md for buttons, fields and other controls.

Make mode switches and the admin tab bar full pills, with a round thumb that slides between options.

## Components

Give each view one gold filled button for its main action. Every other action is a gold outline button or quiet gold text.

Disabled buttons dim and do not react on hover.

Show row status as a coloured dot and a word.

Give every pop-up the same design:
- destructive confirmations are coral, and the confirm button names its action;
- Escape closes the pop-up, Tab stays inside it, and focus returns to what opened it.

Show routine results as short notes in the corner, and keep problems inline next to their cause.

While a list loads, show placeholder rows. If it fails, show a "Couldn't load" line with Retry.

## Motion

Animate only transform and opacity, using the shared soft ease. Entrances are a short fade-up.

Selection highlights slide between options instead of jumping.

With reduced motion, loops stop and changes are instant.

## Do's and Don'ts

- Do keep one accent per view.
- Don't set any text below 12px.
- Don't let any page scroll sideways.
- Don't show table status as capsule pills.
