---
version: alpha
name: Workbench
description: Machined fixture plates on an aluminium bench. Calm, exact, a little tactile.
colors:
  primary: "#2140C9"
  on-primary: "#FFFFFF"
  error: "#B42318"
  light:
    surface: "#E4E7EB"
    surface-plate: "#F3F4F6"
    plate-edge: "#CFD4DA"
    on-surface: "#15171A"
    on-surface-muted: "#5B626B"
    line: "#C3C9D0"
    hole: "#C9CED5"
    primary: "#2140C9"
    primary-soft: "#DEE2F2"
  dark:
    surface: "#0F1113"
    surface-plate: "#181B1E"
    plate-edge: "#262A2F"
    on-surface: "#E7E9EC"
    on-surface-muted: "#8A919A"
    line: "#2A2F35"
    hole: "#0B0C0E"
    primary: "#7F95FF"
    primary-soft: "#242A39"
    error: "#FF7A6B"
typography:
  display:
    fontFamily: Archivo
    fontSize: 44px
    fontWeight: 600
    lineHeight: 1.02
    letterSpacing: -0.01em
    fontVariation: '"wdth" 118'
  amount:
    fontFamily: Archivo
    fontSize: 64px
    fontWeight: 600
    lineHeight: 1
    letterSpacing: -0.02em
    fontVariation: '"wdth" 112'
  plate-title:
    fontFamily: Archivo
    fontSize: 30px
    fontWeight: 700
    lineHeight: 1
    letterSpacing: 0.02em
    fontVariation: '"wdth" 125'
  body-md:
    fontFamily: Archivo
    fontSize: 15px
    fontWeight: 400
    lineHeight: 1.5
  body-sm:
    fontFamily: Archivo
    fontSize: 14px
    fontWeight: 400
    lineHeight: 1.5
  label-md:
    fontFamily: IBM Plex Mono
    fontSize: 12.5px
    fontWeight: 400
    lineHeight: 1.4
    fontFeature: '"tnum"'
  label-sm:
    fontFamily: IBM Plex Mono
    fontSize: 11px
    fontWeight: 500
    lineHeight: 1.3
    fontFeature: '"tnum"'
rounded:
  sm: 3px
  md: 10px
  lg: 14px
  full: 9999px
spacing:
  xs: 4px
  sm: 8px
  md: 16px
  lg: 28px
  xl: 64px
  gutter: 20px
  margin: 40px
  max-width: 1180px
motion:
  state-change:
    duration: 120ms
    delay: 0ms
    timingFunction: cubic-bezier(0.2, 0, 0, 1)
  surface-enter:
    duration: 240ms
    delay: 0ms
    timingFunction: cubic-bezier(0.2, 0, 0, 1)
  surface-exit:
    duration: 160ms
    delay: 0ms
    timingFunction: ease-out
  count-up:
    duration: 600ms
    delay: 0ms
    timingFunction: cubic-bezier(0.2, 0, 0, 1)
components:
  plate:
    backgroundColor: "{colors.light.surface-plate}"
    textColor: "{colors.light.on-surface}"
    rounded: "{rounded.lg}"
    padding: 26px
  plate-dark:
    backgroundColor: "{colors.dark.surface-plate}"
    textColor: "{colors.dark.on-surface}"
  plate-edge:
    backgroundColor: "{colors.light.plate-edge}"
    width: 1px
  plate-edge-dark:
    backgroundColor: "{colors.dark.plate-edge}"
    width: 1px
  fixture-hole:
    backgroundColor: "{colors.light.hole}"
    size: 10px
    rounded: "{rounded.full}"
  fixture-hole-dark:
    backgroundColor: "{colors.dark.hole}"
  bench:
    backgroundColor: "{colors.light.surface}"
    textColor: "{colors.light.on-surface-muted}"
  bench-dark:
    backgroundColor: "{colors.dark.surface}"
    textColor: "{colors.dark.on-surface-muted}"
  button-primary:
    backgroundColor: "{colors.light.on-surface}"
    textColor: "{colors.light.surface}"
    rounded: "{rounded.md}"
    padding: 16px
  button-primary-dark:
    backgroundColor: "{colors.dark.on-surface}"
    textColor: "{colors.dark.surface}"
  button-accent:
    backgroundColor: "{colors.light.primary}"
    textColor: "{colors.on-primary}"
    rounded: "{rounded.md}"
    padding: 11px
  button-accent-dark:
    backgroundColor: "{colors.dark.primary}"
    textColor: "{colors.dark.surface}"
  chip:
    backgroundColor: "{colors.light.surface-plate}"
    textColor: "{colors.light.on-surface-muted}"
    typography: "{typography.label-sm}"
    rounded: "{rounded.full}"
  chip-dark:
    backgroundColor: "{colors.dark.surface-plate}"
    textColor: "{colors.dark.on-surface-muted}"
  found-row:
    backgroundColor: "{colors.light.primary-soft}"
    textColor: "{colors.primary}"
    rounded: "{rounded.md}"
  found-row-dark:
    backgroundColor: "{colors.dark.primary-soft}"
    textColor: "{colors.dark.primary}"
  tick:
    backgroundColor: "{colors.light.line}"
    rounded: "{rounded.sm}"
    height: 22px
  tick-dark:
    backgroundColor: "{colors.dark.line}"
  status-error:
    textColor: "{colors.error}"
  status-error-dark:
    textColor: "{colors.dark.error}"
---

# jigs

## Overview

jigs is a bench of small tools for the chores a wallet leaves behind. Each tool is a **plate**: a machined fixture with two holes at the top and an engraved part number (`J-01`, `J-02`). The look borrows from workshop fixtures and technical drawings, not from crypto dashboards.

It should feel calm, exact and a little tactile. People arrive owed money and slightly unsure; the page answers "how much, from what, and what will I sign" before anything else. Delight comes from the moments that matter: the amount counting up as signatures land, rows checking off, a clean finish. Never from decoration.

Light, dark and system modes are all first class.

## Colors

- **Bench (surface):** brushed aluminium in light, graphite in dark. The page background.
- **Plate (surface-plate):** the slightly brighter machined surface tools sit on. Always paired with a 1px inset edge (`plate-edge`).
- **Ink (on-surface) and Muted (on-surface-muted):** text. Muted carries labels, specs and captions.
- **Layout blue (primary):** the machinist's marking dye. The only accent. Use it for the one action that matters on a screen, dimension lines, the current step and focus.
- **Line:** hairlines, dashed spec rules, empty ticks.
- **Success and Error:** status only, never decoration.

## Typography

- **Archivo** (variable width) carries everything readable. Plate titles are set wide (`wdth` 125) and uppercase, like engraving. The display headline and amounts are slightly wide (`wdth` 112-118).
- **IBM Plex Mono** carries data: addresses, SOL amounts in tables, part numbers, specs, counts. Always tabular numbers.
- Never more than two weights on a plate. Amounts are the largest thing on a tool page.

## Layout

Fixed max width 1180px with 40px margins; single column under 720px. Home is a header, a short headline, the wallet check bar, then a rack of plates in a three-column grid (20px gutter). Tool pages put the outcome in the main column and the signing panel in a sticky right column (380px). Spacing follows 4 / 8 / 16 / 28 / 64.

## Elevation & Depth

Depth comes from the plate, not from shadows. A plate is a tonal step up from the bench with a 1px inset edge and a very soft drop below. Hover lifts a plate 2px and turns its edge blue. Only menus float: a plate with a deeper soft shadow, anchored under the button that opened it.

## Shapes

Plates and panels are 14px, buttons and inputs 10px (concentric with their padding), ticks 3px, chips and toggles fully round. Fixture holes are 10px circles, 14px from the top corners, inset-shaded. Dimension lines are 1px rules with 13px end stops.

## Motion & Micro-interaction

Precise and mechanical, never bouncy. State changes land in 120ms, panels enter in 240ms with a decelerating curve. The returned amount counts up over 600ms when a signature confirms; ticks fill left to right; finished rows check off. Buttons scale to 0.96 on press. Nothing loops. `prefers-reduced-motion` removes count-ups and lifts.

## Voice & Content Strategy

- **Tone:** plain, exact, reassuring. No hype, no exclamation marks, no "unlock" or "seamless".
- **Capitalization:** sentence case everywhere. Plate titles are uppercase through CSS, written in sentence case in source.
- **Terminology:** "close" for empty accounts, "extra rent" for excess withdrawn from accounts that stay open, "signature" (not transaction) for each wallet prompt, "comes back to your wallet" for returned SOL. Tools are "jigs".
- **Actions:** verbs naming the outcome with the count: "Sign 3 of 18", "Check", "Connect wallet".
- **States:** empty says what was checked and that nothing is owed. Errors say what failed and what to do next, never apologise.
- **Numbers:** SOL to 4 decimals in summaries and 6 in tables, thousands separators, addresses shortened to 4 + 4 characters.

## Components

- **Plate:** two fixture holes, a mono part number, wide title, one-line description and an optional found row. Nothing on a plate is decoration: no status lights, no spec lists that repeat on every jig.
- **Found row:** blue-tinted strip with the amount and a link-style count. Dashed outline and muted text when nothing is found.
- **Check bar:** a plate-like strip with a mono address input, a ghost "Check" and an accent "Connect wallet".
- **Amount:** the large number with a dimension line above it and a mono caption below.
- **Ticks:** one per signature; done is ink, current is blue, pending is line.
- **Tag:** a line-edged muted chip naming what happens to a row ("close", "extra rent", "unlocks Dec 2"). Never blue.
- **Signing button:** full width ink button, label left, amount for this signature right.
- **Header:** mark and crumb on the left; on the right a square theme button and the wallet button. "source" lives in the footer.
- **Theme button:** one 36px square, line edge, icon only. Cycles auto, light, dark; the icon shows the current mode.
- **Wallet button:** ink button "Connect wallet" that opens a menu of detected wallets. Once connected it becomes an account button (wallet icon, short address, caret) whose menu offers copy address and disconnect. One wallet connection serves every jig.

## Do's and Don'ts

- Do show what comes back and what will be signed before asking for a signature.
- Do keep blue for one thing per screen.
- Do keep every tool usable with a hardware wallet: one signature at a time, prepared right before it opens.
- Don't use gradients, glows, glass or emoji.
- Don't add a third typeface or a second accent colour.
- Don't show a network fee you can't know. Wallets add their own priority fee and show the final amount when signing.
- Don't animate anything that is not reporting progress or responding to input.
