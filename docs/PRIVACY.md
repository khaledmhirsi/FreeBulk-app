# FreeBulk Privacy Policy

Effective date: 7 December 2026
Contact: khaledmhirsi@hotmail.fr

## The short version

No account. No subscription. No server run by the developer. The developer runs no analytics,
advertising or tracking of their own. Your log stays on your phone. Photos and text you ask the AI
to read go to the AI provider you choose. The one other thing that leaves the phone is the usage and
diagnostic data Google's ML Kit, which reads text in photos on the phone, sends to Google (see
"What leaves the phone, and to whom" below). Nothing else leaves this phone unless you share or save
it yourself.

## What is stored, and where

All on your phone:

- **Your log**: meals, weights, workouts, water, habits, goals, profile answers and settings, in a
  SQLite database inside the app.
- **Meal photos** you scan, in the app's own folder. A scan photo is copied to your photo library only when you tap Save to Photos or turn on Save Scan Photos to Photos. An image you share goes wherever you send it.
- **API keys** you enter, in the iOS Keychain or Android Keystore (via `expo-secure-store`), marked
  this-device-only (`WHEN_UNLOCKED_THIS_DEVICE_ONLY`). One entry per provider.

Device backups: on Android, system backup is turned off for the app. On iPhone, if you back up the
phone to iCloud or a computer, iOS includes the app's data in that backup, as it does for every
app. API keys are not included, because they are this-device-only.

## What leaves the phone, and to whom

Only when you use an AI feature, and only to the one AI provider you chose (Anthropic, OpenAI,
Google or OpenRouter), sent directly from your phone under your own API key:

- meal and nutrition-label photos you scan;
- text the phone reads from a scan photo, with Google’s ML Kit built into the app; it is sent with that photo;
- text you type or dictate to describe a meal, correct a result, or describe a workout;
- with a workout description, your latest logged body weight, to estimate calories burned;
- food names, brands and text the model read from a photo, when the app asks the
  provider to search the web for published nutrition facts (after a photo scan). The provider runs that search with its own search tool.

Your key is sent only to its own provider, to authenticate those requests and to check the key when
you add it. What the provider does with what it receives is governed by **that provider's terms and
privacy policy**, under your account with them. One example to know about: on a free (unpaid)
Gemini API key, Google's terms allow it to use submitted content to improve its products, and
people may review it. The app warns about this when you add a Google key.

Links you tap (studies, support resources, provider pages) open in your browser, which then talks to
that website.

Text in scan photos is read on the phone by Google’s ML Kit, a library built into the app. Google's
library sends Google usage and diagnostic data, such as device model, app version, an install
identifier, and performance and error figures.

Apart from that, nothing leaves this phone unless you share or save it yourself. There is no developer server to send it to.

## Apple Health (iPhone)

If you connect Apple Health, FreeBulk:

- **reads** steps, active energy, workouts and body weight, to show activity next to your log, to
  add burned calories to your target if you turn that on, to mark training days, and to offer
  today's Health weigh-in when you log a weight;
- **writes** the meals you log (calories, protein, carbs, fat) and the weights you log.

Readings from Health are shown, not stored, are never sent to your AI provider and are never in a
backup file. The one exception is a choice you make: if you add a Health weigh-in to your log, it
becomes one of your logged weights like any other. You can change access at any time in the Health
app (Sharing, Apps, FreeBulk).

## Health Connect (Android)

If you connect Health Connect, FreeBulk:

- **reads** steps, active calories, exercise sessions and body weight, for the same reasons as on
  iPhone above;
- **writes** the meals you log (calories, protein, carbs, fat) and the weights you log.

FreeBulk asks only for those six permissions, and Android shows which ones you allowed. Readings
are handled exactly like Apple Health readings above: shown, not stored, never sent to your AI
provider, never in a backup unless you add a Health Connect weigh-in to your log yourself. You can
change access at any time in Health Connect (App permissions, FreeBulk).

## Backups

**Back Up Data** in Profile writes one plain, unencrypted JSON file that you save or share wherever
you choose. It contains your log, goals, habits and settings. It does not contain API keys, photos,
or your Health or reminder permissions. Anyone who has the file can read it.

## Children

FreeBulk is for people aged 13 and over; the onboarding date-of-birth picker does not allow a later
birth date. Under 18, the app will not set a calorie deficit.

## Deleting everything

**Profile, Erase All Data and Start Over** deletes what FreeBulk stored on the phone, including saved
API keys. Erase in the app first: uninstalling alone leaves the saved API key in the device keychain
and anything written to Apple Health (on Android: anything written to Health Connect). Anything already sent to your AI provider is held
under that provider's terms; ask the provider to delete it. A backup file you exported is yours and
must be deleted where you saved it. Photos you saved to your photo library stay there and are deleted in the Photos app.

## Changes

If this policy changes, the new version is posted on this page with a new effective date, and the
change is named in the app's release notes.
