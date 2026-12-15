# Earbud EQ

Cuts painful frequencies **only while one chosen pair of Bluetooth headphones is connected**
(set up for the Tonemac N18). Other headphones and the speaker are untouched.

## Install
1. Copy `EarbudEQ.apk` to the phone and tap it. Allow "Install unknown apps" for your file app when asked.
2. Open **Earbud EQ**, allow Bluetooth ("Nearby devices") and notifications.
3. If the N18 is paired it is picked automatically; otherwise tap *Choose headphones…*.

## Enter the cuts
One per line: `frequency  cut-in-dB  [slope]`

    16k -2             cut 16 kHz by 2 dB (default slope)
    4k -3 very narrow  very steep: only right around 4 kHz (~1/6 octave)
    4k -3 very narrow  very steep: only right around 4 kHz (~1/6 octave)
    3.5k -4 narrow     steep: nearby frequencies barely touched (~1/3 octave)
    8k -3 wide         gentle: spreads to neighbours (~1.5 octaves)
    6k -3 0.5          slope as a width in octaves, 0.1–4 (smaller = steeper)

Cuts only, at most -12 dB each. `#` starts a note. Tap **Save**; changes apply immediately.

## On/off
- Home screen: long-press empty space → Widgets → Earbud EQ (1×1 switch).
- Quick panel: swipe down twice → edit (pencil) → drag in "Earbud EQ".

## Samsung tips
- Settings → Apps → Earbud EQ → Battery → **Unrestricted**, so One UI doesn't put it to sleep.
- If you hear no difference: turn off Dolby Atmos, or set *Method* to "Music apps only".

## Build
`./gradlew assembleDebug` (needs the Android SDK; `testDebugUnitTest` runs the tests).
