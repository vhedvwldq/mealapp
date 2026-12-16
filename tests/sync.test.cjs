const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const file = (name) =>
  fs.readFileSync(require("node:path").join(__dirname, "..", name), "utf8");
const ui = file("index.html").split("<script>")[1].split("</script>")[0];
function app() {
  const ctx = vm.createContext({
    crypto: require("node:crypto").webcrypto,
    document: { getElementById: () => ({ addEventListener() {} }) },
    navigator: {},
  });
  vm.runInContext(file("sync.js") + "\n" + ui, ctx);
  return (code) => vm.runInContext(code, ctx);
}
const setup = `
const db=Object.fromEntries(Object.keys(keys).map(k=>[k,[]]))
const date='2030-01-07'
const food={id:'item',name:'Sample',basis_quantity:100,unit:'g',metadata:{providedAtOffice:true},kcal:101,protein:7,carbs:9,fat:3}
db.ingredients=[food]
db.recipes=[{id:'test',name:'Example',servings:4,category:'breakfast'}]
db.recipe_ingredients=[{recipe_id:'test',ingredient_id:'item',position:2,quantity:80},{recipe_id:'test',ingredient_id:'item',position:1,quantity:120}]
db.settings=[{defaults:{... ${file("meal-plan.json")},optionalAdditions:[]},preferences:{other:true}}]
const account={id:'user'}
installLibrary(...library(db))
const sample={id:'test',servings:2}
const snapshot={kcal:400,protein:20,carbs:30,fat:10}
const meal={meal_date:date,meal_type:'breakfast',payload:sample,nutrition_snapshot:snapshot}
`;
function fixture() {
  let run = app();
  run(setup);
  return run;
}
test("batch quantities become ordered per-serving rows, macros scale independently", () => {
  const run = fixture();
  assert.equal(run("RD.test.ingredients[0].quantity"), 30);
  assert.equal(run("I.item.providedAtOffice"), true);
  assert.equal(run("allowedRecipe('test',0)"), true);
  assert.equal(run("value(sample).k"), 101);
  assert.equal(run("value(sample).p"), 7);
  assert.throws(
    () => run("nutrition([{ingredientId:'item',quantity:1,unit:'ml'}])"),
    /Invalid ingredient/,
  );
});
test("historical logs and extras survive ingredient changes and missing recipes", () => {
  const run = fixture();
  run(
    "db.logs=[meal];db.extras=[{...meal,id:'stable'}];state=unpack(db);I.item.nutrition.kcal=999",
  );
  assert.equal(run("value(sample).k"), 999);
  assert.equal(run("value(state.logs[date][0]).k"), 400);
  assert.equal(run("value(state.extras[date][0]).p"), 20);
  assert.equal(run("delete R.test;value(unpack(db).logs[date][0]).k"), 400);
  assert.throws(
    () => run("meal.nutrition_snapshot={};unpack(db)"),
    /Invalid nutrition/,
  );
});
test("one plan change writes only one slot and no inferred defaults", () => {
  const run = fixture();
  run(
    "const after=fresh(); after.plans[date]=entries(baseline[0]);after.plans[date][0]=sample;const ops=changes(db,fresh(),after)",
  );
  assert.equal(run("ops.length"), 1);
  assert.equal(run("ops[0].next.meal_type"), "breakfast");
  assert.equal(run("changes(db,after,clone(after)).length"), 0);
});
test("new logs capture totals, extra edits retain UUID, removals target only original", () => {
  const run = fixture();
  run(
    "db.extras=[{...meal,id:'stable'}];const before=unpack(db),after=clone(before);after.logs[date]=[sample,null,null,null];after.extras[date][0]={id:'custom',name:'test',nutrition:snapshot,servings:1,_uuid:'stable'};const ops=changes(db,before,after)",
  );
  assert.equal(run("ops[0].next.nutrition_snapshot.kcal"), 101);
  assert.equal(run("ops[1].old.id"), "stable");
  assert.equal(run("ops[1].next.payload._uuid"), undefined);
  assert.equal(
    run("after.extras[date]=[];changes(db,before,after)[1].next"),
    null,
  );
});
test("office, auxiliary and preferences changes preserve unrelated keys", () => {
  const run = fixture();
  run(
    "db.aux_state=[{payload:{unknown:3}}];const before=unpack(db),after=clone(before);after.officeDays[date]=false;after.shopping[date]={key:true};after.targetOverrides=defaultTargets;const ops=changes(db,before,after)",
  );
  assert.equal(run("ops.length"), 3);
  assert.equal(run("ops[0].next.office"), false);
  assert.equal(run("ops[1].next.payload.unknown"), 3);
  assert.equal(run("ops[2].next.preferences.other"), true);
});
test("conditional writes detect stale rows and duplicate inserts, scope to owner", async () => {
  const run = fixture();
  run(`const filters={},api={from(){return this},eq(k,v){filters[k]=v;return this},update(p){this.patch=p;return this},insert(p){this.inserted=p;return this},select(){return this.inserted?{error:{code:'23505'}}:{data:[]}}}
 const op={table:'days',old:{user_id:'user',meal_date:date,revision:4,office:false},next:{office:true}}`);
  await assert.rejects(run("writeRow(api,'user',op)"), /Conflict/);
  assert.equal(run("api.patch.revision"), 5);
  assert.equal(run("filters.revision"), 4);
  assert.equal(run("filters.user_id"), "user");
  await assert.rejects(run("writeRow(api,'different',op)"));
  await assert.rejects(
    run("writeRow(api,'user',{table:'extras',next:{id:'test'}})"),
    /Conflict/,
  );
  assert.equal(run("api.inserted.user_id"), "user");
});
test("unversioned ingredient writes compare original data", async () => {
  const run = fixture();
  await run(`const filters={},api={from(){return this},eq(k,v){filters[k]=v;return this},update(){return this},select(){return {data:[{}]}}}
 writeRow(api,'user',{table:'ingredients',old:{...food,user_id:'user'},next:{kcal:110}})`);
  assert.equal(run("filters.kcal"), 101);
  assert.equal(run("filters.metadata"), '{"providedAtOffice":true}');
});

function reference() {
  const run = app();
  run(`const f=${file("docs/cloud_reference/synthetic_fixtures.json")}
 const db=Object.fromEntries(Object.keys(keys).map(key=>[key,f['mealapp_'+key]]))
 const account={id:db.settings[0].user_id}
 db.settings[0].preferences=f.proposed_populated_preferences
 db.aux_state[0].payload=f.proposed_populated_aux_payload
 installLibrary(...library(db))
 state=unpack(db)
 const before=clone(state), d=db.logs[0].meal_date, id=db.recipes[0].id`);
  return run;
}
test("reference data keeps unlogged slots empty and custom totals unscaled", () => {
  const run = reference();
  assert.equal(run("state.logs[d][2]"), null);
  assert.equal(run("value(state.logs[d][1]).k"), 150);
  assert.equal(run("value(state.logs[d][3]).k"), 400);
  assert.equal(run("allowedRecipe(id,3)&&allowedRecipe(id,1)"), true);
  assert.equal(run("changes(db,before,state).length"), 0);
  assert.equal(run("state.targetOverrides.kcalAverage"), 1900);
  assert.equal(run("state.extras[d][0]._uuid===db.extras[0].id"), true);
});
test("corrections preserve MCP request, portions and ingredient snapshots", () => {
  const run = reference();
  run(`state.logs[d][1]={id:"custom",name:"Correction",servings:1,nutrition:{kcal:123,protein:2,carbs:3,fat:4}}
 const op=changes(db,before,state)[0]`);
  for (const field of [
    "request_id",
    "recipe_log_request",
    "recipe_id",
    "recipe_ingredients",
    "recipe_portions",
    "recipe_batch_servings",
  ]) {
    assert.ok(
      run(
        `op.old.payload.${field}!=null&&same(op.next.payload.${field},op.old.payload.${field})`,
      ),
    );
  }
  assert.equal(run("op.next.nutrition_snapshot.kcal"), 123);
  assert.equal(run("recipeLog(db,op)"), null);
});
test("auxiliary templates survive round trips and edits leave the original row intact", () => {
  const run = reference();
  assert.equal(run("value({id:'D_saved_example',servings:1}).k"), 400);
  run("state.prep[d+'-0']=false;const op=changes(db,before,state)[0]");
  assert.equal(run("op.old.payload.prep[d+'-0']"), true);
  assert.equal(run("op.next.payload.prep[d+'-0']"), false);
  assert.equal(
    run("op.next.payload.savedMeals.D_saved_example.nutrition.kcal"),
    400,
  );
  assert.equal(
    run(
      "state.savedMeals.B_saved_new=clone(state.savedMeals.D_saved_example);changes(db,before,state).map(x=>x.table).join()",
    ),
    "aux_state",
  );
});
test("recipe RPC maps batch amounts and only logs unmodified new servings", () => {
  const run = reference();
  run(`const copy=recipeCopy({id,servings:3,rows:defaultRows(id)},'Copy','Cook')
 const op={table:'logs',next:{meal_date:d,meal_type:'snack',payload:{id,servings:1.5}}}`);
  assert.equal(run("copy.args.p_items[0].quantity"), 300);
  assert.equal(run("copy.args.p_items[0].unit"), "g");
  assert.equal(run("copy.args.p_items[0].ingredient_id"), "fixture_grain");
  assert.equal(run("recipeLog(db,op).args.p_portions"), 1.5);
  assert.equal(
    run("op.next.payload.ingredients=defaultRows(id);recipeLog(db,op)"),
    null,
  );
});


test("recipe rename is a partial edit using stable ID and exact original batch", () => {
  const run=reference();
  run(`const expected=recipeState(db,id); const edit={id,expected,name:'New title',instructions:expected.instructions,rows:defaultRows(id)}; const op=recipeEdit(edit)`);
  assert.equal(run("op.rpc"), "mealapp_update_recipe");
  assert.equal(run("op.args.p_recipe_id"), run("id"));
  assert.equal(run("JSON.stringify(op.args.p_changes)"), '{"name":"New title"}');
  assert.equal(run("op.args.p_expected.ingredients[0].quantity"), 200);
  assert.equal(run("op.args.p_expected.servings"), 2);
});
test("recipe ingredient edits preserve yield, validate, avoid no-op and leave old logs unchanged", () => {
  const run=reference();
  run(`const expected=recipeState(db,id);const edit={id,expected,name:expected.name,instructions:expected.instructions,rows:defaultRows(id)};const beforeLogs=clone(db.logs)`);
  assert.equal(run("recipeEdit(edit)"),null);
  run("edit.rows[0].quantity=75;edit.instructions='Updated instructions';const op=recipeEdit(edit)");
  assert.equal(run("op.args.p_changes.ingredients[0].quantity"),150);
  assert.equal(run("op.args.p_changes.instructions"),"Updated instructions");
  assert.equal(run("op.args.p_changes.servings"),undefined);
  assert.equal(run("same(db.logs,beforeLogs)"),true);
  assert.throws(()=>run("edit.rows[0].quantity=0;recipeEdit(edit)"),/positive quantities/);
});

test("recipe library renders edit controls, while prep remains a temporary batch", () => {
  const run=reference();
  run(`let rendered='';showSheet=html=>rendered=html;openRecipe(id)`);
  assert.equal(run("editor.mode"),"recipe");
  assert.equal(run("editor.servings"),2);
  assert.equal(run("rendered.includes('id=\"recipeName\"')"),true);
  assert.equal(run("rendered.includes('>Save recipe</button>')"),true);
  run("editor.name='Draft name';renderEditor()");
  assert.equal(run("rendered.includes('Draft name')"),true);
  run("openRecipe(id,3)");
  assert.equal(run("editor.mode"),"batch");
  assert.equal(run("rendered.includes('>Save recipe</button>')"),false);
});
