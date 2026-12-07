# Third-party data

The nutrition database the app bundles (`apps/mobile/assets/nutrition.db`) is a separate work from
the application code. The code is AGPL-3.0-or-later; the data keeps the terms of its sources.

## What is bundled today

Built by `tools/nutrition-data/src/build.mjs` (`npm run data:build`), which downloads the releases
pinned in `tools/nutrition-data/src/fetch.mjs` from `https://fdc.nal.usda.gov/fdc-datasets/`.

| Dataset | Release | Foods in the shipped build | License |
|---|---|---|---|
| USDA FoodData Central, Foundation Foods | 2026-04-30 | 135 | CC0 1.0 |
| USDA FoodData Central, SR Legacy | 2018-04 | 7,793 | CC0 1.0 |

The counts come from the `build_manifest` table and the `foods.source` column of the database
checked in at the time of writing (7,928 foods, 14,630 portions, built 2026-09-01). Every row in
`foods` carries `license = 'CC0'`. Rebuild and re-check these numbers when a release changes.

Attribution (not legally required under CC0, given anyway):
U.S. Department of Agriculture, Agricultural Research Service. FoodData Central.

## Not bundled

No Open Food Facts, USDA Branded Foods, or national food tables are in the build. The source
notes in `tools/nutrition-data/README.md` list candidates and their licenses; adding any of them
changes the obligations here (Open Food Facts, for example, is ODbL and share-alike), so this
file must be updated in the same change.

## Data that is not ours and is not bundled

Nutrition facts found by a web lookup are transcribed by the user's own AI provider from the
brand's published page at scan time and stored only on that user's phone.
