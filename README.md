# MealPlan v0.4.1 · Recipe editing review build

The static PWA uses the Supabase JavaScript client with the signed-in user's session and the project's publishable key. The client manages session persistence and refresh in browser storage. Use a trusted browser profile and origin. Sign out on shared devices. Supabase requests are outside the service worker's scope.

## Using the review build

- Sign in with an existing email and password. More shows the current account, sync time, manual refresh, sign-out and ingredient management. New accounts need seeded defaults and library rows.
- Launch, sign-in, resume, reconnect and Sync now read the nine user-scoped tables. An open editor delays background refresh until it closes. The app reads paginated data after a save as well. This can take time on large accounts.
- Open a cloud ingredient recipe from Recipes to edit its name, ingredients and preparation instructions. Save recipe changes the existing record; Save as new recipe creates a separate variation. The recipe editor shows amounts for its stored batch yield. Prep shortcuts still scale a temporary batch. Manual nutrition templates are not supported by the ingredient-recipe update RPC.
- The old mealplan-v1 backup remains separate. Sign out and choose Open local backup only to access it. Local edits stay local. Export JSON includes the current catalog when signed in. Imports require local mode and confirmation. Store exports privately.
- Cloud state stays in memory. Offline edits fail and revert. After a network error or conflict, sync and inspect the changed entries before retrying. A cold start needs connectivity for cloud data.

## Data and review considerations

The two supplied CSVs define columns and indexes. The recipe edit migration below adds an authenticated RPC; no table schema or owner policy changes are included. sync.js uses the supplied keys and compares original values on conditional updates and deletes, including unversioned library rows. Inserts use primary-key uniqueness. Updates increment revision and set updated_at where supplied. Empty results and duplicate insert errors stop the save. Historical calories and macros come from nutrition_snapshot. An explicit change to consumption takes a new snapshot.

Reviewed against the SQL references and synthetic fixtures in `docs/cloud_reference` at main commit `b075536`. These describe the original schema, owner policies and functions. They do not establish the current live configuration. No reference SQL or fixtures should be applied to production.

- Plans and logs are independent. An absent log stays empty. Categories come from the recipe row. The app uses mealapp_save_recipe_v033 to create ingredient recipes with batch quantities and mealapp_log_recipe_v033 to log unmodified catalog recipes in empty slots. If the v0.3.3 function fails with ambiguous column payload (42702), the app inserts the legacy recipe payload and its total snapshot directly under the signed-in owner. The slot primary key rejects collisions. Other RPC errors never trigger this fallback. On success the RPC returns custom entries with total nutrition and a batch snapshot. Explicit corrections preserve request IDs and recipe details. Manual meals, edited portions with ingredient overrides and existing log corrections use direct row writes.
- This release adopts preferences.targetOverrides (null or complete targets) and auxiliary favorites, shopping, prep and savedMeals. These fields are conventions for initially empty objects. Unknown keys are retained. Manual templates use auxiliary savedMeals only. A normalized recipe with the same ID takes precedence without deleting the auxiliary record. Office overrides live in days.
- Matching manual retries of uncertain recipe requests and extra inserts reuse their UUID in the same session until a sync observes the record. Nothing is replayed automatically. Check the cloud after an interrupted request before repeating it, particularly after a reload.
- New batch recipes are atomic. Saving a manual template and a meal uses two writes. If the meal conflicts, the template may remain saved. Refresh before retrying. Concurrent downloads do not provide a single database snapshot. The original recipe creation RPC labels its source as chatgpt even when invoked by the PWA.
- Verify live function availability, owner policies, concurrent MCP edits and large rows. PostgREST comparison filters include original values in request URLs. Protect request logs. Very large filters can exceed gateway limits and fail the save.

## Recipe editing deployment (v0.4.1)

1. Review and apply `supabase/migrations/20261216090000_update_recipe.sql` to a staging Supabase project first. It requires the existing v0.3.3 recipe functions and owner RLS. It updates the recipe and ingredient rows atomically, checks the original recipe against concurrent changes and never modifies meal logs, plans or favorites.
2. Test with a disposable ingredient recipe: rename only, change an amount, swap/add/remove ingredients, change instructions, and verify the same ID, batch yield and new macros. Try an invalid ingredient and stale expected data; no changes should persist. Check non-owner access and historical nutrition snapshots.
3. Deploy the matching MCP server upgrade (v0.3.5) to the existing Supabase Edge Function and refresh MealApp's tool list. The new `update_recipe` tool takes a recipe ID, the current recipe fields from get_recipe as expected, and a partial changes object. It must not be used to create or log a meal. Do not blindly retry a conflict.
4. After migration and backend verification, merge this PR and publish the PWA together with its updated worker. Open online and relaunch. The new cache is mealplan-v041-r1. Live DB and real mobile verification remain pending.

## Verification

From the repository root run `node --test tests/sync.test.cjs` with Node 22 or newer. The prior 11 tests plus two recipe-edit tests passed for mapping, scaling, historical snapshots, change selection, row identity and conflict handling.

For the browser test, run `python -m http.server 8041 --bind 127.0.0.1` and then `python tests/browser.py` in another terminal with Python Playwright and /usr/bin/chromium installed. The 390 × 844 Chromium test passed with mocked Supabase endpoints, including sign-in, authenticated requests, reload, offline rollback, adding and removing a log, recipe creation with a simulated failure and explicit retry, navigation, deferred resume, manual refresh, backup isolation, export, local restore and sign-out. No live database writes or physical iPhone tests were performed.

Run `python tests/upgrade.py` with the full Git history. The test serves v0.2.4 from commit `5739b8f`, switches to the review build at the same origin and checks worker activation, offline startup, cache contents and local backup retention. It passed in Chromium with an iPhone 13 profile. Real iOS WebKit testing is still required. The browser suite also checks two accounts, read-only initial synchronization and conflicting edits and deletions from a simulated second writer. An independent MCP client must enforce its own concurrency checks. Owner RLS alone does not protect against a different client issuing blind writes.

## Preview before merging

Use a clean directory and a separate browser profile on a trusted computer.

```sh
git clone --branch feature/v0.4.0-supabase https://github.com/vhedvwldq/mealapp.git mealapp-review
cd mealapp-review
python3 -m http.server 8041 --bind 127.0.0.1
```

Visit http://127.0.0.1:8041/ and sign in. No build or database setup is required. This targets your real Supabase project. Sync now only reads app tables. Changes such as favorites, office toggles and checklists write immediately. Check history, recipe scaling, targets and More → Sync now before making edits. Sign out and stop the server with Ctrl+C. The signed-out local backup option accesses browser-local data and is not an account-protected vault. Use separate profiles on shared devices.

For an iPhone upgrade rehearsal use a private, separate HTTPS origin. Serve the static files from commit `5739b8f` there first. In Safari choose Share → Add to Home Screen, open the installed app and favorite a sample recipe. Replace the preview files at exactly the same URL with the review branch, including the vendor directory and worker. Reopen online, close fully and relaunch. Check More for 0.4.0, the local favorite in local mode, sign-in, foreground sync and sign-out. A new origin cannot upgrade the production installation.

## Deployment after approval

1. Use a separate HTTPS preview origin for review. Check email/password login and RLS with a test account. Verify defaults, targets, historical totals and a recipe created through MCP. Confirm a concurrent edit produces a visible conflict.
2. Export the old backup. Once reviewed, publish the static files together at the existing GitHub Pages path, including sync.js, cloud.js, vendor and sw.js. No build step is needed. vendor/supabase.js is the UMD distribution from @supabase/supabase-js 2.120.0 with its MIT license.
3. Reopen online and verify More shows 0.4.0. Check the mealplan-v040-r3 cache, Home Screen launch, resume, sign-out, and offline failures on iPhone. The manifest, icons and OAuth consent page are unchanged.

---

## Previous versions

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

