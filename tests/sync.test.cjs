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
