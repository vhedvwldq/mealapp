# MealPlan — mobile PWA prototype 0.1

A static mobile-first vegetarian meal planner, based on the supplied December 2026 meal plan. No dependencies, accounts, build step, analytics, or backend.

## Publish on GitHub Pages
1. Create a public GitHub repository called `mealplan` (GitHub Free supports Pages for public repos).
2. Extract the ZIP and upload all files at the root of the repository, not inside a subfolder. Commit to `main`.
3. Settings → Pages → Build and deployment → Source: Deploy from a branch → Branch: `main` / `(root)` → Save.
4. Once GitHub Pages shows the live URL, open it on the iPhone in Safari. Usually `https://YOUR-USERNAME.github.io/mealplan/`.
5. Safari → Share → Add to Home Screen → enable Open as Web App if shown → Add. Open the icon and allow the first online load. Try again with airplane mode to verify offline support.

For desktop preview, open index.html (browser storage behavior may vary for file URLs). For local web testing, run `python -m http.server 8000` inside this directory and visit `http://localhost:8000`.

## Features
- Daily and weekly plan with repeating baseline; edit meals and servings per date. Meal logs are independent of the plan.
- Original 13 recipes, 6 optional extras, calories/protein, logged history and weekly averages (partial logged days included).
- Recipe search, favorites, batch sizing and temporary ingredient quantity adjustments.
- Fixed baseline prep checklists; update the plan manually if recipes are swapped. Weekends include a Saturday reminder for D4 and Sunday prep for the next week.
- Computed weekly groceries, office-supplied ingredients separated, drained legume package estimates. Extras and pantry inventory excluded.
- Local storage, JSON backup/restore. Export frequently; clearing site data or switching device may erase or separate records. GitHub Pages hosts the app, not your logs; the bundled recipe data and targets are publicly visible if published publicly. Do not upload backup files to GitHub.
- Manifest and service worker for standalone/offline behavior. Install and offline mode have not been tested on a physical iPhone.

## Nutrition limits
Recipe-level calorie/protein totals and ingredient amounts follow the PDF. Summing rounded recipe values may differ by 0.1 g from the displayed PDF daily totals. Carbs and fat are not provided; no invented values. Temporary ingredient edits do not recalculate nutrition or change the saved recipe or shopping list. Whole-serving multipliers do scale the original totals. For future versions, add an ingredient nutrition table and durable custom recipe editing.

## Development
`index.html` contains HTML, CSS, JavaScript, and seed recipe data. `manifest.webmanifest` defines installation metadata; `sw.js` caches the app shell; PNGs are home-screen icons. Keep the repository URL stable so browser storage stays associated with the same site. Bump the service worker cache version when releasing changes, without changing the localStorage key unless migrating data deliberately.
