// Each operation carries the exact row read by this session.
const keys = {
  ingredients: ["id"],
  recipes: ["id"],
  recipe_ingredients: ["recipe_id", "position"],
  logs: ["meal_date", "meal_type"],
  extras: ["id"],
  plans: ["meal_date", "meal_type"],
  days: ["meal_date"],
  settings: [],
  aux_state: [],
};
const categories = ["breakfast", "lunch", "snack", "dinner"];
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
function requireData(
  ok,
  message = "Unsupported cloud data. Check the record format.",
) {
  if (!ok) throw new Error(message);
}
function macros(x) {
  const result = {
    kcal: x?.kcal ?? x?.k,
    protein: x?.protein ?? x?.p,
    carbs: x?.carbs ?? x?.c,
    fat: x?.fat ?? x?.f,
  };
  requireData(
    Object.values(result).every((v) => Number.isFinite(v) && v >= 0),
    "Invalid nutrition data",
  );
  return result;
}
function safeId(id) {
  requireData(
    typeof id === "string" &&
      /^[a-z0-9_.:-]+$/i.test(id) &&
      !(id in {}) &&
      id !== "custom",
    "Unsupported library ID",
  );
  return id;
}
function library(db) {
  const ingredients = db.ingredients.map((x) => {
    requireData(Number.isFinite(x.basis_quantity) && x.basis_quantity > 0);
    return {
      ...x.metadata,
      id: safeId(x.id),
      source: String(x.metadata.source || "cloud"),
      name: x.name,
      nutritionBasis: { quantity: x.basis_quantity, unit: x.unit },
      nutrition: macros(x),
    };
  });
  const byId = new Map(ingredients.map((x) => [x.id, x]));
  const recipes = db.recipes.map((x) => {
    requireData(x.servings > 0);
    const rows = db.recipe_ingredients
      .filter((v) => v.recipe_id === x.id)
      .sort((a, b) => a.position - b.position)
      .map((v) => ({
        ingredientId: v.ingredient_id,
        unit: byId.get(v.ingredient_id).nutritionBasis.unit,
        quantity: v.quantity / x.servings,
      }));
    if (x.manual_nutrition)
      rows.splice(0, rows.length, {
        ingredientId: "custom",
        name: x.name,
        quantity: 1,
        unit: "amount",
        nutrition: macros(x.manual_nutrition),
      });
    if (!rows.length) return null;
    return {
      id: safeId(x.id),
      category: x.category,
      name: x.name,
      instructions: x.instructions,
      ingredients: rows,
    };
  });
  return [
    { ingredients },
    { recipes: recipes.filter(Boolean) },
    db.settings[0]?.defaults,
  ];
}
function unpack(db) {
  const result = fresh(),
    aux = clone(db.aux_state[0]?.payload ?? {}),
    prefs = db.settings[0]?.preferences ?? {};
  for (const field of ["favorites", "prep", "shopping", "savedMeals"])
    result[field] = aux[field] ?? result[field];
  requireData(
    validSavedMeals(result.savedMeals),
    "Invalid saved meal templates",
  );
  registerSavedMeals(result.savedMeals);
  result.targetOverrides = clone(prefs.targetOverrides ?? null);
  requireData(
    !result.targetOverrides || validTargets(result.targetOverrides),
    "Invalid cloud targets",
  );
  for (const x of db.days) result.officeDays[x.meal_date] = x.office;
  for (const table of ["logs", "plans", "extras"])
    for (const x of db[table]) {
      const d = x.meal_date,
        v = clone(x.payload);
      requireData(/^\d{4}-\d{2}-\d{2}$/.test(d));
      delete v._snapshot;
      delete v._uuid;
      if (table !== "plans") {
        v._snapshot = macros(x.nutrition_snapshot);
        if (
          !Object.hasOwn(table === "extras" ? E : R, v.id) &&
          v.id !== "custom"
        ) {
          Object.assign(v, {
            id: "custom",
            name: v.name || "Archived meal",
            nutrition: v._snapshot,
            servings: 1,
          });
        }
        if (v.id === "custom") v.nutrition = macros(v.nutrition ?? v._snapshot);
      }
      requireData(Number.isFinite(v.servings) && v.servings > 0);
      if (table === "extras") {
        v._uuid = x.id;
        (result.extras[d] ??= []).push(v);
      } else {
        const i = categories.indexOf(x.meal_type);
        requireData(i >= 0);
        if (table === "plans" && v.id === "custom")
          v.nutrition = macros(v.nutrition);
        if (table === "plans")
          requireData(v.id === "custom" || Object.hasOwn(R, v.id));
        const day = (result[table][d] ??=
          table === "logs"
            ? Array(4).fill(null)
            : entries(baseline[idx(new Date(d + "T12:00:00"))]));
        day[i] = v;
      }
    }
  return result;
}
function changes(db, before, after) {
  const ops = [];
  function put(table, key, data) {
    const old = db[table].find((r) =>
      keys[table].every((k) => r[k] === key[k]),
    );
    if (
      old?.payload &&
      data?.payload &&
      ["logs", "plans", "extras"].includes(table)
    ) {
      // Keep provenance, including the original MCP request and batch snapshot.
      const { id, name, servings, ingredients, nutrition, ...metadata } =
        old.payload;
      data.payload = { ...metadata, ...data.payload };
    }
    if (old || data)
      ops.push({ table, old, next: data ? { ...key, ...data } : null });
  }
  function consumption(v) {
    const { _uuid, _snapshot, ...payload } = v;
    return { payload, nutrition_snapshot: macros(value(payload)) };
  }
  for (const table of ["plans", "logs", "officeDays", "extras"]) {
    for (const d of new Set([
      ...Object.keys(before[table]),
      ...Object.keys(after[table]),
    ])) {
      const a = before[table][d],
        b = after[table][d];
      if (same(a, b)) continue;
      if (table === "officeDays")
        put("days", { meal_date: d }, b === undefined ? null : { office: b });
      else if (table === "extras") {
        for (const item of a || [])
          if (!b.some((x) => x._uuid === item._uuid))
            put("extras", { id: item._uuid }, null);
        for (const item of b)
          if (
            !same(
              item,
              a?.find((x) => x._uuid === item._uuid),
            )
          )
            put(
              "extras",
              { id: item._uuid || crypto.randomUUID() },
              { meal_date: d, ...consumption(item) },
            );
      } else {
        const previous =
          a ??
          (table === "plans"
            ? entries(baseline[idx(new Date(d + "T12:00:00"))])
            : Array(4).fill(null));
        b.forEach((v, i) => {
          if (!same(previous[i], v))
            put(
              table,
              { meal_date: d, meal_type: categories[i] },
              !v ? null : table === "plans" ? { payload: v } : consumption(v),
            );
        });
      }
    }
  }
  const aux = { ...db.aux_state[0]?.payload };
  let dirty = false;
  for (const k of ["favorites", "prep", "shopping", "savedMeals"])
    if (!same(before[k], after[k])) {
      aux[k] = after[k];
      dirty = true;
    }
  if (dirty) {
    put("aux_state", {}, { payload: aux });
    // A new template must exist before a plan or log references it.
    if (!same(before.savedMeals, after.savedMeals)) ops.unshift(ops.pop());
  }
  if (!same(before.targetOverrides, after.targetOverrides)) {
    let preferences = { ...db.settings[0].preferences };
    preferences.targetOverrides = after.targetOverrides;
    put("settings", {}, { preferences });
  }
  return ops;
}
async function pull(client, uid) {
  return Object.fromEntries(
    await Promise.all(
      Object.entries(keys).map(async ([table, pk]) => {
        const rows = [];
        for (;;) {
          let query = client
            .from("mealapp_" + table)
            .select("*", { count: "exact" })
            .eq("user_id", uid);
          for (const k of ["user_id", ...pk]) query = query.order(k);
          const { data, error, count } = await query.range(
            rows.length,
            rows.length + 499,
          );
          if (error) throw error;
          requireData(data.every((r) => r.user_id === uid));
          rows.push(...data);
          if (rows.length === count) break;
          requireData(
            data.length && rows.length < count,
            "Data changed during download. Sync again.",
          );
        }
        return [table, rows];
      }),
    ),
  );
}
async function writeRow(client, uid, { table, old, next }) {
  const api = client.from("mealapp_" + table);
  let q;
  if (!old)
    q = api.insert(
      Array.isArray(next)
        ? next.map((row) => ({ ...row, user_id: uid }))
        : { ...next, user_id: uid },
    );
  else {
    requireData(old.user_id === uid);
    const patch = { ...next };
    if ("revision" in old) {
      requireData(Number.isSafeInteger(old.revision));
      patch.revision = old.revision + 1;
      patch.updated_at = new Date().toISOString();
    }
    q = next ? api.update(patch) : api.delete();
    // Compare the whole row, even for writers that leave revision unchanged.
    // Never allow a missing primary key to broaden an update or deletion.
    requireData(keys[table].every((k) => old[k] != null));
    for (const [k, v] of Object.entries(old)) {
      q =
        v === null
          ? q.is(k, null)
          : q.eq(k, typeof v === "object" ? JSON.stringify(v) : v);
    }
  }
  const { data, error } = await q.select();
  if (error && error.code !== "23505") throw error;
  requireData(
    !error && data?.length === (Array.isArray(next) ? next.length : 1),
    "Conflict or access denied. Sync and review before retrying.",
  );
  return data[0];
}

// Keep only request identities in memory after an uncertain result. Never replay
// an edit on reconnect. A fresh explicit attempt with identical data may reuse it.
function recipeLog(db, op) {
  const v = op.next?.payload;
  if (
    op.table !== "logs" ||
    op.old ||
    !v ||
    v.ingredients ||
    !db.recipes.some((r) => r.id === v.id && !r.manual_nutrition)
  )
    return null;
  return {
    rpc: "mealapp_log_recipe_v033",
    args: {
      p_recipe_id: v.id,
      p_date: op.next.meal_date,
      p_meal_type: op.next.meal_type,
      p_portions: v.servings,
    },
  };
}
function recipeCopy(editor, name, instructions) {
  const { id, servings, rows } = editor;
  return {
    rpc: "mealapp_save_recipe_v033",
    args: {
      p_name: name,
      p_category: RD[id].category,
      p_servings: servings,
      p_instructions: instructions,
      p_items: rows.map((v) => ({
        ingredient_id: v.ingredientId,
        quantity: v.quantity * servings,
        unit: v.unit,
      })),
    },
  };
}

function isPayloadAmbiguity(call, error) {
  return (
    call.rpc === "mealapp_log_recipe_v033" &&
    error.code === "42702" &&
    /\bpayload\b/i.test(error.message)
  );
}


// Capture exact stored batch quantities rather than reconstructed per-serving floats.
function recipeState(db, id) {
  const r = db.recipes.find(x => x.id === id && !x.manual_nutrition);
  requireData(r, "Recipe is not an editable ingredient recipe");
  return {
    name: r.name, category: r.category, servings: r.servings,
    instructions: r.instructions ?? null,
    ingredients: db.recipe_ingredients.filter(x => x.recipe_id === id)
      .sort((a,b) => a.position-b.position)
      .map(x => ({ingredient_id:x.ingredient_id, quantity:x.quantity,
        unit:db.ingredients.find(i => i.id === x.ingredient_id).unit})),
  };
}
function recipeEdit(editor) {
  const {id, expected, name, instructions, rows} = editor;
  const clean = name.trim();
  requireData(clean.length >= 1 && clean.length <= 200, "Enter a recipe name (1–200 characters)");
  requireData(instructions.length <= 12000, "Instructions are too long");
  requireData(rows.length >= 1 && rows.length <= 100 && rows.every(x =>
    x.ingredientId !== "custom" && Object.hasOwn(I,x.ingredientId) &&
    x.unit === I[x.ingredientId].nutritionBasis.unit && Number.isFinite(x.quantity) &&
    x.quantity > 0 && x.quantity * expected.servings <= 100000),
    "Use 1–100 library ingredients with positive quantities");
  const changes = {};
  if (clean !== expected.name) changes.name = clean;
  if (instructions !== (expected.instructions ?? "")) changes.instructions = instructions;
  if (!same(rows, defaultRows(id))) changes.ingredients = rows.map((x,i) => {
    const original = expected.ingredients[i];
    const unchanged = original && original.ingredient_id === x.ingredientId &&
      original.unit === x.unit && original.quantity / expected.servings === x.quantity;
    return {ingredient_id:x.ingredientId, unit:x.unit,
      quantity:unchanged ? original.quantity : Number((x.quantity * expected.servings).toPrecision(12))};
  });
  return Object.keys(changes).length ? {
    rpc:"mealapp_update_recipe",
    args:{p_recipe_id:id,p_expected:expected,p_changes:changes},
  } : null;
}
