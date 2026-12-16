begin;
-- Apply after recipe_functions.sql (v0.3.3). No data backfill.
-- Both clients use the same owner-scoped transaction and optimistic check.
create or replace function public.mealapp_update_recipe(
  p_recipe_id text, p_expected jsonb, p_changes jsonb
) returns jsonb
language plpgsql volatile security invoker set search_path = '' as $$
declare
  u uuid := auth.uid();
  r public.mealapp_recipes%rowtype;
  old_items jsonb; current_state jsonb; next_state jsonb;
  item jsonb; pos integer := 0;
begin
  if u is null then raise exception 'Authentication required' using errcode='42501'; end if;
  if jsonb_typeof(p_expected) is distinct from 'object'
     or jsonb_typeof(p_changes) is distinct from 'object'
     or p_changes = '{}'::jsonb
     or (p_changes - array['name','category','servings','instructions','ingredients']) <> '{}'::jsonb
  then raise exception 'Invalid recipe update' using errcode='22023'; end if;

  perform pg_advisory_xact_lock(hashtextextended(u::text,330));
  select * into r from public.mealapp_recipes where user_id=u and id=p_recipe_id for update;
  if not found then raise exception 'Recipe not found' using errcode='22023'; end if;
  if r.manual_nutrition is not null then
    raise exception 'Manual nutrition recipes are not ingredient recipes' using errcode='22023';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('ingredient_id',ri.ingredient_id,'quantity',ri.quantity,'unit',i.unit) order by ri.position),'[]'::jsonb)
    into old_items from public.mealapp_recipe_ingredients ri
    join public.mealapp_ingredients i on i.user_id=ri.user_id and i.id=ri.ingredient_id
    where ri.user_id=u and ri.recipe_id=r.id;
  current_state := jsonb_build_object('name',r.name,'category',r.category,'servings',r.servings,'instructions',r.instructions,'ingredients',old_items);
  if current_state is distinct from p_expected then
    raise exception 'Recipe changed since it was opened. Retrieve or sync it again and review before saving.' using errcode='40001';
  end if;
  next_state := current_state || p_changes;
  if jsonb_typeof(next_state->'name') is distinct from 'string'
     or length(trim(next_state->>'name')) not between 1 and 200
     or jsonb_typeof(next_state->'category') is distinct from 'string'
     or (next_state->>'category') not in ('breakfast','lunch','snack','dinner')
     or jsonb_typeof(next_state->'servings') is distinct from 'number'
     or jsonb_typeof(next_state->'instructions') not in ('string','null')
     or length(coalesce(next_state->>'instructions','')) > 12000
  then raise exception 'Invalid recipe fields' using errcode='22023'; end if;
  perform public.mealapp_calculate_batch(next_state->'ingredients',(next_state->>'servings')::numeric);

  update public.mealapp_recipes set
    name=trim(next_state->>'name'), category=next_state->>'category',
    servings=(next_state->>'servings')::numeric, instructions=next_state->>'instructions'
    where user_id=u and id=p_recipe_id;
  -- Preserve the existing recipe ID and metadata, including creation_request.
  -- Never touch plans, logs, favorites or nutritional snapshots.
  if p_changes ? 'ingredients' and (next_state->'ingredients') is distinct from old_items then
    delete from public.mealapp_recipe_ingredients where user_id=u and recipe_id=p_recipe_id;
    for item in select value from jsonb_array_elements(next_state->'ingredients') loop
      insert into public.mealapp_recipe_ingredients(user_id,recipe_id,position,ingredient_id,quantity)
      values(u,p_recipe_id,pos,item->>'ingredient_id',(item->>'quantity')::numeric);
      pos:=pos+1;
    end loop;
  end if;
  return public.mealapp_get_recipe_detail(p_recipe_id);
end; $$;
revoke all on function public.mealapp_update_recipe(text,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.mealapp_update_recipe(text,jsonb,jsonb) to authenticated;
commit;
