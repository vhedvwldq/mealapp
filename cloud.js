const client = supabase.createClient(
  "https://fwhgyfonzeqgwtdlspjs.supabase.co",
  "sb_publishable_ceKq-nptTh3SAoEtVOgiqg_v3iPjEh6",
  {
    global: {
      fetch: (url, init) => fetch(url, { ...init, cache: "no-store" }),
    },
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: false,
    },
  },
);
let localMode = false,
  account = null,
  db = null,
  committed = null,
  busy = false,
  problem = "",
  synced = "",
  generation = 0,
  refreshPending = false;
function accountView() {
  return `<div class="card"><h2>Account & sync</h2>
 ${
   account
     ? `<p style="overflow-wrap:anywhere">${esc(account.email)}</p>
 <p class="muted">${synced ? "Last synced " + esc(synced) : "Waiting for cloud data"}</p>
 <div class="split"><button class="btn" onclick="refresh()">Sync now</button><button class="btn secondary" onclick="logout()">Sign out</button></div>
 ${db ? '<button class="link" onclick="ingredientForm()">Manage ingredients ›</button>' : ""}`
     : `<form onsubmit="login(event)"><label class="label">Email<input class="wide" type="email" id="email" autocomplete="username" required></label>
 <label class="label">Password<input class="wide" type="password" id="password" autocomplete="current-password" required></label>
 <button class="btn full">Sign in</button></form>`
 }
 ${localMode ? '<p class="notice">Local mode. Changes stay on this device.</p>' : ""}
 <p class="muted">Cloud edits require a connection. Your original local backup stays on this device.</p>
 ${!account && !localMode ? '<button class="link" onclick="openLocal()">Open local backup only ›</button>' : ""}
 </div>`;
}
function statusLine() {
  return problem
    ? `<div role="alert" class="notice">${esc(problem)} ${account ? '<button class="link" onclick="refresh()">Sync now</button>' : ""}</div>`
    : "";
}
function lock(on, label = "") {
  busy = on;
  for (const id of ["app", "nav", "sheet"]) $(id).inert = on;
  $("progress").textContent = label;
  $("progress").hidden = !on;
  if (!on && refreshPending && !$("sheet").open) {
    refreshPending = false;
    setTimeout(refresh, 0);
  }
}
async function login(event) {
  event.preventDefault();
  lock(true, "Signing in…");
  try {
    const { error } = await client.auth.signInWithPassword({
      email: $("email").value.trim(),
      password: $("password").value,
    });
    if (error) throw error;
  } catch (e) {
    problem = e.message;
    render();
  } finally {
    lock(false);
  }
}
async function logout() {
  lock(true, "Signing out…");
  try {
    const { error } = await client.auth.signOut({ scope: "local" });
    if (error) throw error;
  } catch (e) {
    problem = e.message;
    render();
  } finally {
    lock(false);
  }
}
const requestIds = new Map();
function sessionChanged(event, session) {
  const user = session?.user ?? null;
  if (user?.id === account?.id && event !== "INITIAL_SESSION") return;
  generation++;
  requestIds.clear();
  localMode = false;
  account = user;
  db = committed = null;
  state = fresh();
  R = {};
  RD = {};
  I = {};
  E = {};
  office = [];
  filter = "All";
  clearTimeout(timer);
  $("toast").textContent = "";
  $("toast").classList.add("hidden");
  current = new Date();
  current.setHours(12, 0, 0, 0);
  baseline = [];
  targets = {};
  defaultTargets = {};
  editor = null;
  closeSheet();
  $("sheet").replaceChildren();
  synced = problem = query = "";
  tab = "Today";
  refreshPending = false;
  lock(false);
  render();
  if (user) setTimeout(refresh, 0);
}
async function openLocal() {
  if (account || busy) return;
  const token = generation;
  lock(true, "Opening backup…");
  try {
    state = {
      ...fresh(),
      ...JSON.parse(localStorage.getItem("mealplan-v1") || "{}"),
    };
    await loadDatabase(token);
    if (token === generation) {
      localMode = true;
      problem = "";
      go("More");
    }
  } catch (e) {
    if (token === generation) {
      problem = "Cannot open the local backup.";
      localMode = false;
      render();
    }
  } finally {
    if (token === generation) lock(false);
  }
}
async function restoreLocal(data) {
  const token = generation,
    previous = state;
  lock(true, "Checking backup…");
  try {
    state = { ...fresh(), ...data };
    await loadDatabase(token);
    requireData(token === generation && validBackup(data));
  } catch (e) {
    if (token === generation) {
      state = previous;
      await loadDatabase(token);
    }
    throw e;
  } finally {
    if (token === generation) lock(false);
  }
}
function installRows(rows) {
  const [i, r, m] = library(rows);
  requireData(
    m?.weeklyPlan?.length === 7 && validTargets(m.targets),
    "Cloud default settings are missing or invalid.",
  );
  state = fresh();
  installLibrary(i, r, m);
  state = unpack(rows);
  requireData(Array.isArray(state.favorites) && state.prep && state.shopping);
  for (const day of Object.values(state.extras)) day.forEach(extraName);
  for (const day of Object.values(state.logs))
    for (const v of day) if (v) displayName(v);
  for (const ids of baseline)
    for (const id of ids)
      requireData(Object.hasOwn(R, id), "Missing weekly recipe");
  for (const day of Object.values(state.plans)) day.forEach(value);
  applyTargets();
  committed = clone(state);
  db = rows;
}
async function synchronize(ops = null) {
  if (!account || busy) return false;
  const token = generation,
    uid = account.id,
    previous = db;
  lock(true, ops ? "Saving…" : "Syncing…");
  let sent = false;
  try {
    requireData(navigator.onLine, "Offline. No edits queued.");
    if (ops) {
      requireData(!problem && db, "Sync before editing.");
      requireData(
        ops.every(
          (op) => !["recipes", "recipe_ingredients"].includes(op.table),
        ),
        "Save a new recipe copy instead.",
      );
      for (const op of ops) {
        requireData(token === generation, "Session changed");
        sent = true;
        const call = op.rpc ? op : recipeLog(db, op);
        const extra = op.table === "extras" && !op.old;
        if (call?.rpc === "mealapp_update_recipe") {
          // CAS makes retries safe; an uncertain result must be synced and reviewed.
          const { error } = await client.rpc(call.rpc, call.args);
          if (error) throw error;
        } else if (call || extra) {
          const key = JSON.stringify(
            call || [op.next.meal_date, op.next.payload],
          );
          const id =
            requestIds.get(key) ?? (extra ? op.next.id : crypto.randomUUID());
          requestIds.set(key, id);
          if (call) {
            const { error } = await client.rpc(call.rpc, {
              ...call.args,
              p_request_id: id,
            });
            if (error) {
              // v0.3.3 can fail before inserting because a local PL/pgSQL
              // variable shadows mealapp_logs.payload. Only retry this rollback.
              if (token !== generation || !isPayloadAmbiguity(call, error))
                throw error;
              await writeRow(client, uid, {
                ...op,
                next: {
                  ...op.next,
                  payload: { ...op.next.payload, request_id: id },
                },
              });
            }
          } else
            await writeRow(client, uid, { ...op, next: { ...op.next, id } });
        } else await writeRow(client, uid, op);
      }
    }
    if (token !== generation) return false;
    const rows = await pull(client, uid);
    if (token !== generation) return false;
    installRows(rows);
    for (const [key, id] of requestIds) {
      if (
        rows.extras.some((x) => x.id === id) ||
        rows.logs.some((x) => x.payload.request_id === id) ||
        rows.recipes.some((x) => x.id === "R-" + id)
      )
        requestIds.delete(key);
    }
    synced = new Date().toLocaleString();
    problem = "";
    render();
    return true;
  } catch (e) {
    if (token !== generation) return false;
    db = previous;
    if (db) installRows(db);
    problem =
      (sent ? "Save incomplete or unconfirmed. Review after syncing. " : "") +
      (e.message || "Sync failed");
    closeSheet();
    render();
    toast(problem);
    return false;
  } finally {
    if (token === generation) lock(false);
  }
}
function refresh() {
  if (!account) return;
  if (busy || $("sheet").open) {
    refreshPending = true;
    return;
  }
  refreshPending = false;
  return synchronize();
}
async function save() {
  if (!account) {
    if (!localMode) return false;
    saveLocal();
    return true;
  }
  try {
    return await synchronize(changes(db, committed, state));
  } catch (e) {
    installRows(db);
    problem = e.message;
    closeSheet();
    render();
    return false;
  }
}
function ingredientForm(id = "") {
  if (!db) return;
  const x = I[id];
  showSheet(
    sheetHead("Ingredients") +
      `<select onchange="ingredientForm(this.value)"><option value="">New ingredient</option>${ingOptions(id)}</select>
 ${manualFields(x)}<label class="label">Basis quantity<input class="wide" type="number" id="basis" value="${x?.nutritionBasis.quantity ?? 100}"></label>
 <label class="label">Unit<input class="wide" id="unit" value="${esc(x?.nutritionBasis.unit ?? "g")}" ${x ? "readonly" : ""}></label>
 <button class="btn full" onclick="storeIngredient('${id}')">Save ingredient</button>`,
  );
}
async function storeIngredient(id) {
  const item = readManual(),
    unit = $("unit").value.trim(),
    basis_quantity = Number($("basis").value);
  if (!item || !unit || !Number.isFinite(basis_quantity) || basis_quantity <= 0)
    return toast("Check name, basis, unit and nutrition");
  const old = db.ingredients.find((x) => x.id === id);
  const next = {
    id: id || "i_" + crypto.randomUUID(),
    name: item.name,
    basis_quantity,
    unit,
    ...item.nutrition,
  };
  if (await synchronize([{ table: "ingredients", old, next }])) closeSheet();
}
async function saveBatch() {
  const { id, rows } = editor;
  if (!rows.length || rows.some((x) => x.ingredientId === "custom"))
    return toast("Use library ingredients for a batch recipe");
  const name = prompt("New recipe name", (editor.name || R[id][0]) + " copy")?.trim();
  if (!name) return;
  const instructions =
    (editor.instructions ?? RD[id].instructions)?.trim() || prompt("Instructions")?.trim();
  if (!instructions || rows.some((x) => x.quantity <= 0))
    return toast("Provide instructions and positive amounts");
  if (await synchronize([recipeCopy(editor, name, instructions)])) closeSheet();
}
$("sheet").addEventListener("close", () => {
  if (refreshPending) refresh();
});
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) refresh();
});
// Do not restore a previous account's rendered page from the back/forward cache.
window.addEventListener("pagehide", (e) => {
  if (e.persisted) document.body.hidden = true;
});
window.addEventListener("pageshow", (e) => {
  if (e.persisted) location.reload();
});
window.addEventListener("online", refresh);
window.addEventListener("offline", () => {
  if (account) {
    problem = "Offline. No edits queued.";
    render();
  }
});
client.auth.onAuthStateChange(sessionChanged);


async function saveRecipeEdit() {
  if (!account || busy || editor?.mode !== "recipe") return;
  let op;
  try { op = recipeEdit(editor); }
  catch (e) { return toast(e.message); }
  if (!op) { closeSheet(); return; }
  if (await synchronize([op])) { closeSheet(); render(); toast("Recipe saved"); }
}
