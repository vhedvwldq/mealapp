# MealPlan v0.2.4

Adds all database ingredients to Extras (quantity in native units) and optional saving of manually entered meals to the recipe library. Saved lunch/dinner meals are shared. Saved meals have no known shopping quantities. Existing localStorage key and backup version are retained. Export a backup before updating. Upload all files to the same GitHub Pages repository.

# MealPlan v0.2.3

Static mobile-first PWA. No build step or backend. Replace the existing repository files at the same GitHub Pages path. Export a backup from More before upgrading. Keep the installed app and its URL; the storage key remains `mealplan-v1` so the existing state is retained. Open the app online after deployment and reload or close/reopen to pick up the new service worker. Verify More says Version 0.2.3. iOS may retain the old Home Screen icon; only consider removing and re-adding the shortcut after exporting a backup.

## Source files
- `index.html`: UI and nutrition calculation engine.
- `ingredients.json`: nutritional reference quantities and units; calories are independent of P/C/F. IDs must remain stable. Office supplied flags identify salad bases.
- `recipes.json`: original 13 recipes plus L5–L7 office base recipes. All quantities are per serving.
- `meal-plan.json`: weekly rotation, office days, targets and extras.
- `manifest.webmanifest`, `sw.js`, icons: PWA shell and offline cache.

## Usage
Today → Edit plan or Edit log → choose a recipe, change salad base (keeps non-office additions), add/swap/remove ingredients, adjust quantities, save. Recipe defaults stay unchanged. Restore recipe resets the ingredients of the currently selected recipe. Substitutions start at the replacement ingredient's database reference quantity, not an automatic nutritional equivalence. Batch preparation scales whole-batch ingredient quantities while keeping per-portion nutrition unchanged. Batch-only edits are temporary; save a date-specific variation through Today. Shopping uses saved plans, not actual logs or unsaved batch edits. Office ingredients count as supplied only on office days for lunch. The original prep checklist is fixed. The original weekly rotation is unchanged. Existing logs recalculate using the new database; old backups remain supported. Data are local; no sync. Do not add private information to the public repo.

## Data decisions
Supplied nutritional values and all original recipe quantities are retained. Two ingredients were added: office lettuce (estimated 1 portion, 15 kcal, 1 g protein, 3 g carbs, 0.2 g fat) and cooked quinoa (USDA FoodData Central SR Legacy 168917, per 100 g: 120 kcal, 4.4 g protein, 21.3 g carbs, 1.92 g fat). Default office quinoa portion is an editable 150 g estimate; pasta is 200 g cooked, as supplied. No dressing in any base. Office meal templates are not complete meals. Reusable custom ingredient/recipe authoring is not implemented yet. Default goals are in meal-plan.json; local overrides are edited in More and exported with backups. If you edit the database, preserve IDs and measurement units used by existing logs. Existing logs are not immutable nutritional snapshots.

## Local testing
Run `python -m http.server 8000` from this directory, then open `http://localhost:8000/`. JSON is fetched at runtime, so opening index.html directly from disk may not work. The main UI and calculation interactions were exercised in Chromium with local JSON fetch and storage mocked in-browser because the test environment blocked localhost navigation. Real network caching, persistence and iOS installation must still be checked on-device.

## Changes in v0.2.1
- Tap Office day / Home day on Today or Week to override the default for that date. Existing planned meals and logs stay unchanged; shopping updates office-supplied ingredients. Tap again to return to the baseline.
- Lunch and dinner share all lunch/dinner recipes in the meal picker. Recipe library categories remain as originally defined.
- Extras → Add → Custom accepts a name and independent calories, protein, carbs and fat for the total consumed. Custom entries can be edited or removed, are included in daily totals, weekly logged averages, history and backups, and are not reusable library ingredients.
- Older backups are supported; no storage key change.

## Changes in v0.2.2
- In the meal editor, Add custom ingredient accepts a name and declared nutrition for one amount. It adds that amount to the currently selected servings; changing servings scales it proportionately. Edit nutrition or remove it just like other ingredients. Custom rows live inside the saved plan/log, not the shared ingredient database.
- Choose Custom meal in any meal slot to enter total nutrition for a whole meal without ingredients. Available for planned and logged meals. Edit or replace it later.
- Both use independent calories, are included in totals, history and backups, and do not change default recipes. Custom planned entries are excluded from automated shopping because they lack purchase quantities. Existing backup format and storage key remain unchanged.

## Changes in v0.2.3
- Today shows four progress bars with actual consumed amounts, central target, shaded acceptable range, and text status. Scale extends to 115% of the upper range; larger amounts saturate visually but remain numerically visible.
- Edit targets from Today or More. All four minimum, target and maximum values are editable, validated, saved locally and included in backups. Restore defaults clears local overrides. Targets apply globally (including history); original meal logs and recipes are untouched. Older backups without overrides use the new defaults.
- Default kcal 2100 (2000–2200), protein 135 g (130–140), carbs 244 g (210–280), fat 65 g (55–75). Calories are independent of macro targets.
