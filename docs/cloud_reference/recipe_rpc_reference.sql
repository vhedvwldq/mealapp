begin;
-- No data migration. All functions run with the caller's privileges and owner RLS.
create or replace function public.mealapp_calculate_batch(p_items jsonb, p_servings numeric)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare u uuid := auth.uid(); item jsonb; ing public.mealapp_ingredients%rowtype; q numeric;
 k numeric:=0; p numeric:=0; c numeric:=0; f numeric:=0; total jsonb;
begin
 if u is null then raise exception 'Authentication required' using errcode='42501'; end if;
 if p_servings is null or not (p_servings between 0.01 and 1000) then raise exception 'Invalid serving count' using errcode='22023'; end if;
 if p_items is null or jsonb_typeof(p_items) <> 'array' then raise exception 'Ingredients must be an array' using errcode='22023'; end if;
 if jsonb_array_length(p_items) not between 1 and 100 then raise exception 'Use 1 to 100 ingredients' using errcode='22023'; end if;
 for item in select value from jsonb_array_elements(p_items) loop
  if jsonb_typeof(item) <> 'object' or jsonb_typeof(item->'quantity') is distinct from 'number' then raise exception 'Invalid ingredient quantity' using errcode='22023'; end if;
  q := (item->>'quantity')::numeric;
  if not (q > 0 and q <= 100000) then raise exception 'Invalid ingredient quantity' using errcode='22023'; end if;
  select * into ing from public.mealapp_ingredients where user_id=u and id=item->>'ingredient_id';
  if not found then raise exception 'Unknown ingredient ID: %', left(coalesce(item->>'ingredient_id',''),100) using errcode='22023'; end if;
  if ing.unit is distinct from item->>'unit' then raise exception 'Unit mismatch for %; expected %', ing.id,ing.unit using errcode='22023'; end if;
  k:=k+ing.kcal*q/ing.basis_quantity; p:=p+ing.protein*q/ing.basis_quantity; c:=c+ing.carbs*q/ing.basis_quantity; f:=f+ing.fat*q/ing.basis_quantity;
 end loop;
 return jsonb_build_object('servings',p_servings,'batch',jsonb_build_object('kcal',k,'protein',p,'carbs',c,'fat',f),'per_serving',jsonb_build_object('kcal',k/p_servings,'protein',p/p_servings,'carbs',c/p_servings,'fat',f/p_servings));
end; $$;

create or replace function public.mealapp_get_recipe_detail(p_recipe_id text)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare u uuid:=auth.uid(); r public.mealapp_recipes%rowtype; items jsonb; calc jsonb; n jsonb;
begin
 if u is null then raise exception 'Authentication required' using errcode='42501'; end if;
 select * into r from public.mealapp_recipes where user_id=u and id=p_recipe_id;
 if not found then raise exception 'Recipe not found' using errcode='22023'; end if;
 select coalesce(jsonb_agg(jsonb_build_object('ingredient_id',i.id,'quantity',ri.quantity,'unit',i.unit,'name',i.name) order by ri.position),'[]'::jsonb) into items from public.mealapp_recipe_ingredients ri join public.mealapp_ingredients i on i.user_id=ri.user_id and i.id=ri.ingredient_id where ri.user_id=u and ri.recipe_id=r.id;
 if r.manual_nutrition is not null then
  raise exception 'Manual-nutrition recipes require log_meal with confirmed totals' using errcode='22023';
 end if;
 calc:=public.mealapp_calculate_batch(items,r.servings);
 return jsonb_build_object('id',r.id,'name',r.name,'category',r.category,'servings',r.servings,'instructions',r.instructions,'ingredients',items,'nutrition',calc);
end; $$;

create or replace function public.mealapp_log_recipe_v033(p_recipe_id text,p_date date,p_meal_type text,p_portions numeric,p_request_id uuid)
returns jsonb language plpgsql volatile security invoker set search_path = '' as $$
declare u uuid:=auth.uid(); detail jsonb; per jsonb; snap jsonb; payload jsonb; old public.mealapp_logs%rowtype; spec jsonb;
begin
 if u is null then raise exception 'Authentication required' using errcode='42501'; end if;
 if p_request_id is null or p_date is null or p_meal_type is null or p_meal_type not in ('breakfast','lunch','snack','dinner') or p_portions is null or not (p_portions between 0.01 and 100) then raise exception 'Invalid log parameters' using errcode='22023'; end if;
 -- Serialize recipe writes for this owner; ordinary log_meal writes are still protected by the primary key.
 perform pg_advisory_xact_lock(hashtextextended(u::text, 330));
 spec:=jsonb_build_object('recipe_id',p_recipe_id,'date',p_date,'meal_type',p_meal_type,'portions',p_portions);
 select * into old from public.mealapp_logs where user_id=u and payload->>'request_id'=p_request_id::text limit 1;
 if found then
  if old.payload->'recipe_log_request'=spec then return jsonb_build_object('date',old.meal_date,'meal_type',old.meal_type,'payload',old.payload,'nutrition_snapshot',old.nutrition_snapshot,'replayed',true); end if;
  raise exception 'Request ID already used with different data' using errcode='22023';
 end if;
 detail:=public.mealapp_get_recipe_detail(p_recipe_id); per:=detail->'nutrition'->'per_serving';
 snap:=jsonb_build_object('kcal',(per->>'kcal')::numeric*p_portions,'protein',(per->>'protein')::numeric*p_portions,'carbs',(per->>'carbs')::numeric*p_portions,'fat',(per->>'fat')::numeric*p_portions);
 if (snap->>'kcal')::numeric>20000 or (snap->>'protein')::numeric>2000 or (snap->>'carbs')::numeric>2000 or (snap->>'fat')::numeric>2000 then raise exception 'Meal exceeds supported nutrition limits' using errcode='22023'; end if;
 -- Custom payload keeps older UI compatibility; preserve recipe reference, portion count, and ingredient snapshot.
 payload:=jsonb_build_object('id','custom','name',detail->>'name','servings',1,'nutrition',snap,'recipe_id',p_recipe_id,'recipe_portions',p_portions,'recipe_ingredients',detail->'ingredients','recipe_batch_servings',detail->'servings','request_id',p_request_id,'recipe_log_request',spec);
 insert into public.mealapp_logs(user_id,meal_date,meal_type,payload,nutrition_snapshot) values(u,p_date,p_meal_type,payload,snap) on conflict(user_id,meal_date,meal_type) do nothing;
 if not found then raise exception 'Meal slot already occupied; nothing overwritten' using errcode='22023'; end if;
 return jsonb_build_object('date',p_date,'meal_type',p_meal_type,'payload',payload,'nutrition_snapshot',snap,'replayed',false);
end; $$;

create or replace function public.mealapp_save_recipe_v033(p_request_id uuid,p_name text,p_category text,p_servings numeric,p_instructions text,p_items jsonb,p_log_date date default null,p_meal_type text default null,p_portions numeric default null)
returns jsonb language plpgsql volatile security invoker set search_path = '' as $$
declare u uuid:=auth.uid(); rid text:='R-'||p_request_id::text; spec jsonb; existing jsonb; detail jsonb; logged jsonb; item jsonb; pos integer:=0;
begin
 if u is null then raise exception 'Authentication required' using errcode='42501'; end if;
 if p_request_id is null or p_name is null or length(trim(p_name)) not between 1 and 200 or p_category is null or p_category not in ('breakfast','lunch','snack','dinner') or p_instructions is null or length(p_instructions) not between 1 and 12000 then raise exception 'Invalid recipe parameters' using errcode='22023'; end if;
 if (p_log_date is null and (p_meal_type is not null or p_portions is not null)) or (p_log_date is not null and (p_meal_type is null or p_portions is null)) then raise exception 'Incomplete log parameters' using errcode='22023'; end if;
 perform pg_advisory_xact_lock(hashtextextended(u::text,330));
 spec:=jsonb_build_object('name',trim(p_name),'category',p_category,'servings',p_servings,'instructions',p_instructions,'items',p_items,'log_date',p_log_date,'meal_type',p_meal_type,'portions',p_portions);
 select metadata->'creation_request' into existing from public.mealapp_recipes where user_id=u and id=rid;
 if found then
  if existing is distinct from spec then raise exception 'Request ID already used with different recipe data' using errcode='22023'; end if;
 else
  perform public.mealapp_calculate_batch(p_items,p_servings);
  insert into public.mealapp_recipes(user_id,id,name,category,servings,instructions,metadata) values(u,rid,trim(p_name),p_category,p_servings,p_instructions,jsonb_build_object('creation_request',spec,'source','chatgpt'));
  for item in select value from jsonb_array_elements(p_items) loop
   insert into public.mealapp_recipe_ingredients(user_id,recipe_id,position,ingredient_id,quantity) values(u,rid,pos,item->>'ingredient_id',(item->>'quantity')::numeric);
   pos:=pos+1;
  end loop;
 end if;
 detail:=public.mealapp_get_recipe_detail(rid);
 if p_log_date is not null then logged:=public.mealapp_log_recipe_v033(rid,p_log_date,p_meal_type,p_portions,p_request_id); end if;
 return jsonb_build_object('recipe',detail,'logged_meal',logged);
end; $$;

revoke all on function public.mealapp_calculate_batch(jsonb,numeric),public.mealapp_get_recipe_detail(text),public.mealapp_log_recipe_v033(text,date,text,numeric,uuid),public.mealapp_save_recipe_v033(uuid,text,text,numeric,text,jsonb,date,text,numeric) from public,anon,authenticated;
grant execute on function public.mealapp_calculate_batch(jsonb,numeric),public.mealapp_get_recipe_detail(text),public.mealapp_log_recipe_v033(text,date,text,numeric,uuid),public.mealapp_save_recipe_v033(uuid,text,text,numeric,text,jsonb,date,text,numeric) to authenticated;
commit;
