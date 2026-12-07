# FreeBulk

A protein-first food tracker for people who lift and do not have time to cook. It never shows a
number it cannot justify.

Three loops and nothing else: **log in seconds**, **know what to eat next**, **see you are on track**.
No subscription, no paywall, no account, no server.

<img src="docs/img/sprint-1127/home-midday.png" alt="FreeBulk Summary screen: protein ring, calories, Next Up suggestions" width="320" />

> **Status: alpha.** Tested with unit tests (969 passing) and run on the iOS Simulator and an Android
> emulator. It has not been run on a physical phone in its current form: Apple Health, reminders,
> widgets and live AI scans are unverified on a device. See `docs/HANDOFF-2026-11-27.md` and `VERIFICATION.md`.

## What works today

Setup is 7 screens (6 if you maintain): welcome, goal, sex and birth date, height and weight,
workouts, goal weight, and your plan, which lands on Summary. AI keys, Apple Health and reminders are
set up later from Profile. You must be at least 13; under 18 the app never sets a calorie deficit.

**Log in seconds**
- **Photo scans** with your own AI key: the model names the components, the deterministic engine does
  every number, and each row shows its uncertainty range and source. Portion chips (×0.5 to ×2), add a
  missed item, and "Fix result" in a sentence.
- **Food and Nutrition Facts** camera modes.
- **Food search**, **quick add**, **saved meals**, **log again**, and **Fast Meals**: grab-and-go and
  eating-out options with protein first.
- **Describe a meal** in words or by dictation. With a key, your provider reads the text; without one
  (or on "Use Offline Match"), a small offline parser reads simple lists like "200 g chicken breast,
  1 cup cooked rice". Stated amounts are kept as stated.
- Tap a logged meal to change grams, move it to another meal, or delete it with undo.

**Know what to eat next**
- **Next Up** on the Summary screen: what you still need today, split over the meals left, with
  suggestions built from the bundled food database and your own logs.
- Training-day targets, and a staples list for the week.

**See you are on track**
- Protein-first Summary ring, daily quests, a 7-day consistency count that never resets to zero,
  habits (water, optional creatine), a weekly review, pace coaching on your weigh-in trend, and short
  lessons.
- **Adaptive targets** from your weigh-in trend, with safety floors; change goal or pace without
  erasing your log.
- Exercise logging (MET-based for runs and lifting; Describe is AI-estimated and says so).
- A health score with a published formula exists but is off by default.

On both platforms: a Health connection (Apple Health on iPhone, Health Connect on Android: writes
meals and weight; reads steps, active energy, workouts for training days and weight for weigh-ins),
reminders (capped, with back-off) and a Today home-screen widget. The iPhone widget also has
Lock Screen sizes. Android needs Android 8.0 or later.

---

## Why this exists

Photo calorie trackers converged on a bad pattern: show one confident number, hide the uncertainty, and
paywall the correction. The number is a guess — portion estimation alone carries 26–37%+ MAPE across
every published model — and presenting a guess as a fact is the actual product failure.

FreeBulk is built around one rule:

> **The inference model never owns a number the user sees.**

The model is a perception device. It answers *what foods are here, what form are they in, how big
relative to what else is in frame, what reference objects are visible, what could I not see.* Then:

- **Grams** come from a deterministic reconciliation ladder — packaged label, discrete count, your
  personal prior, reference-object geometry, standard portion, and only last the model's own estimate.
  When the top two sources disagree by more than 35%, that becomes a *question*, not a blend.
- **Nutrition** comes from a real database row, snapshotted at log time and immutable thereafter.
- **Totals** are arithmetic.
- **Confidence** comes from measured per-category error against a kitchen-scale-weighed golden set —
  not from asking the model how sure it is.

Every consequence of that rule is a feature: corrections are free and offline, historical logs never
silently change, and the two worst bugs in this product category become structurally impossible.

## How AI is used

Photo scans and described meals use **your own key** when you have one (Anthropic, OpenAI, or Google paid
tier). The photo or text goes to the provider you named and nowhere else, along with your latest logged
weight for a described workout, text the phone reads from a scan photo with Google’s ML Kit (built into the app, sent with that photo), and food names, brands and text read from a photo, which the provider searches
the web for. See [`docs/PRIVACY.md`](docs/PRIVACY.md). Search, quick
add, saved meals, the offline describe parser, Next Up and the whole correction flow work with no key.

On-device inference is not built. It will be offered only after its accuracy is measured.

## What we deliberately do not clone

No paywalled shutter button. No social feed. No streak that resets to zero, and nothing to buy back. No opaque "AI health score".
No red numbers for missed goals — red is reserved for safety warnings, never for food or bodies.

## Repository layout

```
apps/mobile/      the Expo app — the ONLY package with React Native imports
packages/         pure TypeScript, importable under plain Node:
  core-schema     Zod source of truth for every payload shape
  gram-engine     the reconciliation ladder, densities, yields, oil absorption
  resolver        food name → database row (FTS5 candidates + six-signal scoring)
  totals          recompute, macro reconciliation, rounding
  confidence      measured bands, structural widening, per-meal quadrature
  repair          the question bank and expected-value gating
  goals           BMR/TDEE/macros, EWMA trend, adaptive TDEE
  prompt          system prompt, few-shots, prompt versioning
  db-adapter      one interface, two impls: expo-sqlite | better-sqlite3
  clamp           the deterministic sanity clamp
eval/             accuracy harness — imports the real engine, runs under Node
```

**`packages/*` must stay React-Native-free.** This is enforced by `npm run check:node-purity`, which
both scans for forbidden imports and actually imports every package under bare Node. It is not a style
rule: the accuracy harness has to run the *real* gram engine and resolver against the golden set. If
those become RN-only, the harness can only score raw model output — which measures the wrong thing,
because most of the accuracy lives between the model and the number.

## Put it on your phone

You build it yourself — that is the deal with an app that has no server, no account, and no store
listing taking a cut. One-time setup, ~20 minutes.

**iPhone** (needs a Mac with [Xcode](https://apps.apple.com/app/xcode/id497799835)):

```bash
git clone https://github.com/khaledmhirsi/FreeBulk-app.git
cd FreeBulk-app && npm install
npm run data:build                      # builds the bundled USDA nutrition database
cd apps/mobile && npm run prebuild      # generates the native project
open ios/FreeBulk.xcworkspace              # then: pick your phone, press Run (⌘R)
```

Xcode will ask you to pick a signing team the first time — your free Apple ID works (apps signed
this way re-install every 7 days; a $99/yr developer account removes that limit).

**Android** (any computer with [Android Studio](https://developer.android.com/studio)'s SDK):

```bash
git clone https://github.com/khaledmhirsi/FreeBulk-app.git
cd FreeBulk-app && npm install
npm run data:build
cd apps/mobile && npx expo run:android --variant release   # phone plugged in, USB debugging on
```

Photo scans use your own AI key (Anthropic, OpenAI, or Google), added in Profile or from a scan
screen — typically well under a cent per scan, and the app works without one for search
and manual logging.

## Your data stays yours

- Everything lives in a local SQLite database on the phone. App updates do not delete it.
  **Erase All Data and Start Over** in Profile deletes everything FreeBulk stored, including saved API
  keys. Uninstalling deletes the database, but on iPhone it leaves the saved key in the Keychain and
  anything already written to Apple Health, so erase in the app first.
- **Back Up Data** in Profile writes one JSON file with every meal, weight, workout, goal and setting.
  **Restore from a Backup** on the first onboarding screen (or in Profile) brings it back on a new phone.
- Your API key is never in a backup: keys live in the OS Keychain/Keystore. Re-enter it after a restore.
- What leaves the phone: photos and text you ask the AI to read, sent to your AI provider (details in
  [`docs/PRIVACY.md`](docs/PRIVACY.md)). Text in scan photos is read on the phone by Google's ML Kit, built
  into the app; Google's library sends Google usage and diagnostic data (such as device model, app version,
  an install identifier and performance and error figures). Nothing else. Apple Health writes stay on the phone, in Health.
- Android system backup is off (`allowBackup: false`). On iPhone, an iCloud or computer backup of the
  phone includes the app's data, as for any app; API keys are this-device-only and are not included.
- No Firebase and no push. The expo-camera barcode scanner is switched off, so its Google Play services
  dependency is not linked.

## Development

Requires Node ≥ 20.19.

```bash
npm install
npm run data:build   # once, builds the bundled nutrition database
npm run check        # lint + typecheck + tests + node-purity + data:verify
```

**Expo Go is not a supported development mode.** The camera, SQLite, Keychain key storage, HealthKit,
and file export/import all require a compiled app — build with Xcode or `expo run:android` as shown
above.

## Licensing

Application code is **AGPL-3.0-or-later**, with a GNU AGPL §7 additional permission allowing
distribution through app stores — see [`LICENSE`](LICENSE). Without that grant, App Store distribution
would conflict with the AGPL.

The bundled nutrition database is a **separate work under separate terms**. Today it is built only from
USDA FoodData Central (CC0 1.0); see [`THIRD-PARTY-DATA.md`](THIRD-PARTY-DATA.md). Data licenses and code licenses are legally
independent; neither discharges the other.

## Medical disclaimer

FreeBulk's estimates are AI-generated approximations and may not be accurate. FreeBulk is not a medical
device and does not diagnose, treat, cure, or prevent any medical condition. It is not a substitute for
professional nutritional or medical guidance — consult a registered dietitian or healthcare provider for
personalized advice.
