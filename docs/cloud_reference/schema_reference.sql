-- Reference only: existing schema, DO NOT execute on production. Seed omitted.
begin;
-- MealApp v0.3.0: initial schema, fresh project only.
-- Run together with policies and seed in one transaction (setup.sql).
create table public.mealapp_ingredients (
 user_id uuid not null references auth.users(id) on delete cascade,
 id text not null, name text not null, basis_quantity numeric not null check (basis_quantity > 0),
 unit text not null, kcal numeric not null check (kcal >= 0), protein numeric not null check (protein >= 0),
 carbs numeric not null check (carbs >= 0), fat numeric not null check (fat >= 0),
 metadata jsonb not null default '{}'::jsonb,
 primary key(user_id,id)
);
create table public.mealapp_recipes (
 user_id uuid not null references auth.users(id) on delete cascade,
 id text not null, name text not null, category text not null check(category in ('breakfast','lunch','snack','dinner')),
 servings numeric not null check(servings > 0), instructions text, metadata jsonb not null default '{}'::jsonb,
 manual_nutrition jsonb, primary key(user_id,id)
);
create table public.mealapp_recipe_ingredients (
 user_id uuid not null, recipe_id text not null, position integer not null check(position >= 0),
 ingredient_id text not null, quantity numeric not null check(quantity > 0),
 primary key(user_id,recipe_id,position),
 foreign key(user_id,recipe_id) references public.mealapp_recipes(user_id,id) on delete cascade,
 foreign key(user_id,ingredient_id) references public.mealapp_ingredients(user_id,id)
);
create table public.mealapp_settings (
 user_id uuid primary key references auth.users(id) on delete cascade,
 defaults jsonb not null, preferences jsonb not null default '{}'::jsonb,
 revision bigint not null default 1, updated_at timestamptz not null default now()
);
create table public.mealapp_plans (
 user_id uuid not null references auth.users(id) on delete cascade,
 meal_date date not null, meal_type text not null check(meal_type in ('breakfast','lunch','snack','dinner')),
 payload jsonb not null check(jsonb_typeof(payload)='object'),
 revision bigint not null default 1, updated_at timestamptz not null default now(),
 primary key(user_id,meal_date,meal_type)
);
create table public.mealapp_logs (
 user_id uuid not null references auth.users(id) on delete cascade,
 meal_date date not null, meal_type text not null check(meal_type in ('breakfast','lunch','snack','dinner')),
 payload jsonb not null check(jsonb_typeof(payload)='object'),
 nutrition_snapshot jsonb not null check(jsonb_typeof(nutrition_snapshot)='object'),
 revision bigint not null default 1, updated_at timestamptz not null default now(),
 primary key(user_id,meal_date,meal_type)
);
create table public.mealapp_extras (
 user_id uuid not null references auth.users(id) on delete cascade,
 id uuid not null default gen_random_uuid(), meal_date date not null,
 payload jsonb not null check(jsonb_typeof(payload)='object'),
 nutrition_snapshot jsonb not null check(jsonb_typeof(nutrition_snapshot)='object'),
 revision bigint not null default 1, updated_at timestamptz not null default now(),
 primary key(user_id,id)
);
create table public.mealapp_days (
 user_id uuid not null references auth.users(id) on delete cascade,
 meal_date date not null, office boolean not null,
 revision bigint not null default 1, updated_at timestamptz not null default now(),
 primary key(user_id,meal_date)
);
create table public.mealapp_aux_state (
 user_id uuid primary key references auth.users(id) on delete cascade,
 payload jsonb not null default '{}'::jsonb check(jsonb_typeof(payload)='object'),
 revision bigint not null default 1, updated_at timestamptz not null default now()
);
-- Explicit grants and owner-only RLS. No anonymous access.
alter table public.mealapp_ingredients enable row level security;
revoke all on table public.mealapp_ingredients from public, anon, authenticated;
grant select, insert, update, delete on table public.mealapp_ingredients to authenticated;
create policy owner_select on public.mealapp_ingredients for select to authenticated using ((select auth.uid()) = user_id);
create policy owner_insert on public.mealapp_ingredients for insert to authenticated with check ((select auth.uid()) = user_id);
create policy owner_update on public.mealapp_ingredients for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy owner_delete on public.mealapp_ingredients for delete to authenticated using ((select auth.uid()) = user_id);
alter table public.mealapp_recipes enable row level security;
revoke all on table public.mealapp_recipes from public, anon, authenticated;
grant select, insert, update, delete on table public.mealapp_recipes to authenticated;
create policy owner_select on public.mealapp_recipes for select to authenticated using ((select auth.uid()) = user_id);
create policy owner_insert on public.mealapp_recipes for insert to authenticated with check ((select auth.uid()) = user_id);
create policy owner_update on public.mealapp_recipes for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy owner_delete on public.mealapp_recipes for delete to authenticated using ((select auth.uid()) = user_id);
alter table public.mealapp_recipe_ingredients enable row level security;
revoke all on table public.mealapp_recipe_ingredients from public, anon, authenticated;
grant select, insert, update, delete on table public.mealapp_recipe_ingredients to authenticated;
create policy owner_select on public.mealapp_recipe_ingredients for select to authenticated using ((select auth.uid()) = user_id);
create policy owner_insert on public.mealapp_recipe_ingredients for insert to authenticated with check ((select auth.uid()) = user_id);
create policy owner_update on public.mealapp_recipe_ingredients for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy owner_delete on public.mealapp_recipe_ingredients for delete to authenticated using ((select auth.uid()) = user_id);
alter table public.mealapp_settings enable row level security;
revoke all on table public.mealapp_settings from public, anon, authenticated;
grant select, insert, update, delete on table public.mealapp_settings to authenticated;
create policy owner_select on public.mealapp_settings for select to authenticated using ((select auth.uid()) = user_id);
create policy owner_insert on public.mealapp_settings for insert to authenticated with check ((select auth.uid()) = user_id);
create policy owner_update on public.mealapp_settings for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy owner_delete on public.mealapp_settings for delete to authenticated using ((select auth.uid()) = user_id);
alter table public.mealapp_plans enable row level security;
revoke all on table public.mealapp_plans from public, anon, authenticated;
grant select, insert, update, delete on table public.mealapp_plans to authenticated;
create policy owner_select on public.mealapp_plans for select to authenticated using ((select auth.uid()) = user_id);
create policy owner_insert on public.mealapp_plans for insert to authenticated with check ((select auth.uid()) = user_id);
create policy owner_update on public.mealapp_plans for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy owner_delete on public.mealapp_plans for delete to authenticated using ((select auth.uid()) = user_id);
alter table public.mealapp_logs enable row level security;
revoke all on table public.mealapp_logs from public, anon, authenticated;
grant select, insert, update, delete on table public.mealapp_logs to authenticated;
create policy owner_select on public.mealapp_logs for select to authenticated using ((select auth.uid()) = user_id);
create policy owner_insert on public.mealapp_logs for insert to authenticated with check ((select auth.uid()) = user_id);
create policy owner_update on public.mealapp_logs for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy owner_delete on public.mealapp_logs for delete to authenticated using ((select auth.uid()) = user_id);
alter table public.mealapp_extras enable row level security;
revoke all on table public.mealapp_extras from public, anon, authenticated;
grant select, insert, update, delete on table public.mealapp_extras to authenticated;
create policy owner_select on public.mealapp_extras for select to authenticated using ((select auth.uid()) = user_id);
create policy owner_insert on public.mealapp_extras for insert to authenticated with check ((select auth.uid()) = user_id);
create policy owner_update on public.mealapp_extras for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy owner_delete on public.mealapp_extras for delete to authenticated using ((select auth.uid()) = user_id);
alter table public.mealapp_days enable row level security;
revoke all on table public.mealapp_days from public, anon, authenticated;
grant select, insert, update, delete on table public.mealapp_days to authenticated;
create policy owner_select on public.mealapp_days for select to authenticated using ((select auth.uid()) = user_id);
create policy owner_insert on public.mealapp_days for insert to authenticated with check ((select auth.uid()) = user_id);
create policy owner_update on public.mealapp_days for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy owner_delete on public.mealapp_days for delete to authenticated using ((select auth.uid()) = user_id);
alter table public.mealapp_aux_state enable row level security;
revoke all on table public.mealapp_aux_state from public, anon, authenticated;
grant select, insert, update, delete on table public.mealapp_aux_state to authenticated;
create policy owner_select on public.mealapp_aux_state for select to authenticated using ((select auth.uid()) = user_id);
create policy owner_insert on public.mealapp_aux_state for insert to authenticated with check ((select auth.uid()) = user_id);
create policy owner_update on public.mealapp_aux_state for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy owner_delete on public.mealapp_aux_state for delete to authenticated using ((select auth.uid()) = user_id);
commit;
