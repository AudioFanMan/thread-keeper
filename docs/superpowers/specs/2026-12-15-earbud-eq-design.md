# Earbud EQ (Android) — design

## Intent
The Tonemac N18 Bluetooth earbuds are sometimes painful to listen to; over-ear
headphones are fine. The system equalizer changes every output. The user wants
an app that cuts specific painful frequencies **only while the N18 is
connected**, entered as a simple list (`16k -2` = cut 16 kHz by 2 dB), with an
on/off switch reachable from the home screen. The user will later research the
list (from an engineer's YouTube video) and type it in.

Phone: Samsung Galaxy S24 Ultra (One UI, Android 14+).

## Goals
- Cuts apply only while the chosen Bluetooth device is connected and the toggle is on.
- Frequency list typed as text, one per line, editable in the app without rebuilding.
- Per-entry slope/width option, plus a default slope for entries without one.
- One-tap home-screen widget and a Quick Settings tile; both show state.
- Survives reboot.

## Non-goals / anti-goals
- No boosts (cuts only, floor -12 dB): a typo must never make the earbuds harsher or louder.
- Must not change the sound of other headphones or the phone speaker.
- No Play Store publishing; sideloaded APK.

## Approaches
1. **Global output effect (session 0) only** — `DynamicsProcessing` attached to
   the global mix. Simple, reaches every app on most phones; deprecated and some
   Samsung/Dolby setups or apps bypass it.
2. **Per-app audio sessions only** — listen for `OPEN_AUDIO_EFFECT_CONTROL_SESSION`
   broadcasts that music apps (Spotify, YouTube Music, Samsung Music…) send.
   Reliable per app, but misses apps that don't announce their session (YouTube, browsers).
3. **Both (chosen)** — attach globally and to each announced session. Per-session
   attachments cover what the global effect misses on Samsung. Same filter on both,
   so the result is consistent. Approved by the user ("create the app").

## Design
- **Entry format:** `<freq> <gain> [width]`, e.g. `16k -2`, `3.5k -4 narrow`, `6k -3 0.5`.
  - freq: Hz, with optional `k` (20 Hz–20 kHz).
  - gain: dB, must be ≤ 0, clamped to −12.
  - width (the "slope" into nearby frequencies): `narrow` (≈1/3 octave),
    `medium` (≈2/3 octave), `wide` (≈1.5 octaves) or a number in octaves (0.1–4).
    Smaller = steeper, more surgical cut. Default set by a global setting (medium).
  - `#` starts a comment; blank lines ignored; bad lines reported, not applied.
- **Engine:** `DynamicsProcessing` (API 28+) with a fine pre-EQ (many bands,
  log-spaced 20 Hz–20 kHz, ~1/12 octave). Each band's gain = sum of the user's
  bell (peaking) curves evaluated at that band's frequency, so overlapping cuts add
  like a parametric EQ. A pure-Kotlin curve calculator is unit-tested.
- **Device detection:** user picks the device from paired Bluetooth devices
  (stored by MAC address). A foreground service watches A2DP connect/disconnect
  and turns the effect on/off. Persistent notification shows state while connected.
- **Controls:** Quick Settings tile + 1×1 home-screen widget toggling "enabled";
  the main screen has the same switch, device picker, list editor, default slope,
  and a curve preview.
- **Boot:** receiver restarts the service on boot if enabled.

## Delivery
App source in `android-eq/` on branch `claude/modest-rubin-kl60k8`; debug-signed
APK built here and sent to the user to sideload.

## Left to the builder
Band count, colors, icon, exact layout.
