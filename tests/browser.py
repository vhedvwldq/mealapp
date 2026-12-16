import json, time, uuid, base64
from playwright.sync_api import sync_playwright

pw = sync_playwright().start()
b = pw.chromium.launch(executable_path="/usr/bin/chromium", args=["--no-sandbox"])
p = b.new_page(viewport={"width": 390, "height": 844})
errors = []
p.on("pageerror", lambda e: errors.append(str(e)))

uid = str(uuid.uuid4())


def token(x):
    return base64.urlsafe_b64encode(json.dumps(x).encode()).decode().strip("=")


jwt = (
    token({"alg": "HS256"})
    + "."
    + token({"sub": uid, "exp": int(time.time() + 3600)})
    + "."
    + token("mock")
)
data = {
    k: []
    for k in "settings ingredients recipes recipe_ingredients days logs extras plans aux_state".split()
}
data["settings"] = [
    dict(defaults=json.load(open("meal-plan.json")), preferences={}, revision=1)
]
for i in json.load(open("ingredients.json"))["ingredients"]:
    data["ingredients"].append(
        dict(
            id=i["id"],
            name=i["name"],
            basis_quantity=i["nutritionBasis"]["quantity"],
            unit=i["nutritionBasis"]["unit"],
            metadata={},
            **i["nutrition"]
        )
    )
for r in json.load(open("recipes.json"))["recipes"]:
    data["recipes"].append(
        dict(
            id=r["id"],
            category=r["category"],
            servings=1,
            name=r["name"],
            instructions=r.get("instructions"),
            metadata={},
        )
    )
    for pos, x in enumerate(r["ingredients"]):
        data["recipe_ingredients"].append(
            dict(
                recipe_id=r["id"],
                position=pos,
                quantity=x["quantity"],
                ingredient_id=x["ingredientId"],
            )
        )
for rows in data.values():
    for row in rows:
        row["user_id"] = uid


save_ids = []
log_errors = []
requests = []
from urllib.parse import urlsplit, parse_qs

data["aux_state"] = [dict(user_id=uid, revision=1, payload={"favorites": ["D1"]})]


def api(route):
    req = route.request
    if "/auth/" in req.url:
        return route.fulfill(
            json=dict(
                access_token=jwt,
                token_type="bearer",
                expires_in=3600,
                refresh_token=str(uuid.uuid4()),
                user=dict(id=uid, email="mock@example.org"),
            )
        )
    assert req.headers["authorization"] == "Bearer " + jwt
    requests.append(req.method)
    table = req.url.split("?")[0].split("mealapp_")[-1]
    if table == "save_recipe_v033":
        args = req.post_data_json
        assert args["p_servings"] == 2 and args["p_category"] == "breakfast"
        save_ids.append(args["p_request_id"])
        if len(save_ids) == 1:
            return route.fulfill(status=409, json={"message": "Simulated save failure"})
        rid = "R-" + save_ids[-1]
        data["recipes"].append(
            dict(
                data["recipes"][0],
                id=rid,
                servings=2,
                name=args["p_name"],
                category=args["p_category"],
            )
        )
        for pos, item in enumerate(args["p_items"]):
            data["recipe_ingredients"].append(
                dict(
                    user_id=uid,
                    recipe_id=rid,
                    position=pos,
                    ingredient_id=item["ingredient_id"],
                    quantity=item["quantity"],
                )
            )
        return route.fulfill(json={"recipe": {"id": rid}})
    if table == "update_recipe":
        args = req.post_data_json
        rid = args["p_recipe_id"]
        r = next(x for x in data["recipes"] if x["id"] == rid)
        current = {k:r[k] for k in ("name","category","servings","instructions")}
        current["ingredients"] = [
            dict(ingredient_id=x["ingredient_id"],quantity=x["quantity"],
                 unit=next(i["unit"] for i in data["ingredients"] if i["id"]==x["ingredient_id"]))
            for x in sorted(data["recipe_ingredients"],key=lambda x:x["position"]) if x["recipe_id"]==rid
        ]
        if current != args["p_expected"]:
            return route.fulfill(status=409,json={"code":"40001","message":"Recipe changed since it was opened"})
        changes = args["p_changes"]
        for k,v in changes.items():
            if k != "ingredients":
                r[k]=v
        if "ingredients" in changes:
            data["recipe_ingredients"]=[x for x in data["recipe_ingredients"] if x["recipe_id"]!=rid]
            for pos,x in enumerate(changes["ingredients"]):
                data["recipe_ingredients"].append(dict(user_id=uid,recipe_id=rid,position=pos,ingredient_id=x["ingredient_id"],quantity=x["quantity"]))
        return route.fulfill(json={"id":rid})
    if table == "log_recipe_v033":
        if log_errors:
            return route.fulfill(status=400, json=log_errors.pop())
        args = req.post_data_json
        assert args["p_meal_type"] == "breakfast" and args["p_portions"] == 1
        snap = dict(kcal=150, protein=5, carbs=27, fat=2)
        row = dict(
            user_id=uid,
            meal_type=args["p_meal_type"],
            meal_date=args["p_date"],
            payload=dict(
                id="custom",
                servings=1,
                name="Example",
                recipe_id=args["p_recipe_id"],
                request_id=args["p_request_id"],
                nutrition=snap,
            ),
            nutrition_snapshot=snap,
        )
        data["logs"].append(row)
        return route.fulfill(json=row)
    rows = data[table]
    if req.method == "GET":
        assert "user_id=eq." + uid in req.url
    if req.method == "POST":
        row = req.post_data_json
        if table == "logs":
            assert row["user_id"] == uid and row["payload"]["request_id"]
            if rows:
                return route.fulfill(
                    status=409, json={"code": "23505", "message": "occupied"}
                )
        rows.append(row)
        return route.fulfill(json=[row], status=201)
    if req.method in ("DELETE", "PATCH"):
        query = parse_qs(urlsplit(req.url).query)
        original = rows[0]
        for k, v in original.items():
            check = query[k][0]
            if isinstance(v, dict):
                if json.loads(check[3:]) != v:
                    return route.fulfill(json=[])
            elif check != "eq." + str(v):
                return route.fulfill(json=[])
    if req.method == "DELETE":
        return route.fulfill(json=[rows.pop()])
    assert req.method == "GET"
    route.fulfill(
        json=rows,
        headers={
            "Access-Control-Expose-Headers": "Content-Range",
            "Content-Range": ("0-" + str(len(rows) - 1) if rows else "*")
            + "/"
            + str(len(rows)),
        },
    )


p.route("https://*.supabase.co/**", api)
p.goto("http://127.0.0.1:8041/")
p.wait_for_selector("#email")
backup = json.dumps(dict(favorites=["B1"]))
p.evaluate("backup=>localStorage.setItem('mealplan-v1',backup)", backup)
p.fill("#email", "mock@example.org")
p.fill("#password", str(uuid.uuid4()))
p.click('button:has-text("Sign in")')
p.wait_for_function("!!db && !busy")
assert p.evaluate("state.favorites.join() === 'D1'")
assert requests == ["GET"] * 9
assert p.evaluate("localStorage.getItem('mealplan-v1')") == backup
# Another writer changes the same row without bumping revision.
data["aux_state"][0]["payload"]["favorites"] = ["B1", "D1"]
p.evaluate("favorite('S1')")
assert p.evaluate("problem.includes('Conflict')")
assert data["aux_state"][0]["payload"]["favorites"] == ["B1", "D1"]
p.evaluate("refresh()")
assert p.evaluate("state.favorites.join()==='B1,D1'")
assert p.evaluate("!problem")
assert p.evaluate("!!db")
assert all(not data[t] for t in ["logs", "extras", "plans"])
p.context.set_offline(True)
p.wait_for_function("!navigator.onLine")
p.evaluate("toggleLog(0)")
assert not data["logs"] and p.evaluate("!logs(current)[0] && !!problem")
p.context.set_offline(False)
p.wait_for_function("!problem && !busy")
p.evaluate("toggleLog(0)")
assert len(data["logs"]) == 1
p.reload()
p.wait_for_function("!!db && !busy")
assert p.evaluate("!problem")
assert p.evaluate("!!logs(current)[0]._snapshot")
assert p.locator(".meal .name").first.inner_text() == "Example"
assert "150 kcal" in p.locator(".meal small").first.inner_text()
assert "Logged:" not in p.locator(".meal").first.inner_text()
for name in ["Week", "Shop", "Recipes", "Today", "More"]:
    p.evaluate('go("' + name + '")')
p.evaluate("toggleLog(0)")
# If a second writer has corrected the log, the stale removal must fail.
assert not data["logs"]
p.evaluate("go('Today')")
assert p.locator(".meal .name").first.inner_text() == p.evaluate(
    "displayName(plan(current)[0])"
)
log_errors.append(dict(code="42501", message="permission denied"))
p.evaluate("toggleLog(0)")
assert not data["logs"] and p.evaluate("problem.includes('permission denied')")
p.evaluate("refresh()")
ambiguous = dict(code="42702", message='column reference "payload" is ambiguous')
log_errors.append(ambiguous)
p.evaluate("toggleLog(0)")
assert len(data["logs"]) == 1 and p.evaluate("!problem")
assert data["logs"][0]["payload"]["id"] == p.evaluate("plan(current)[0].id")
assert data["logs"][0]["nutrition_snapshot"] == p.evaluate(
    "macros(value(plan(current)[0]))"
)
# Another writer fills the slot during the fallback.
occupied = data["logs"][0]
p.evaluate("toggleLog(0)")
data["logs"].append(occupied)
log_errors.append(ambiguous)
p.evaluate("toggleLog(0)")
assert data["logs"] == [occupied] and p.evaluate("problem.includes('Conflict')")
p.evaluate("refresh()")
data["logs"][0]["nutrition_snapshot"]["kcal"] = 678
p.evaluate("toggleLog(0)")
assert p.evaluate("problem.includes('Conflict')") and len(data["logs"]) == 1
p.evaluate("refresh()")
assert p.evaluate("value(logs(current)[0]).k===678")
# A second writer adds a recipe and an ingredient while the editor is open.
p.evaluate('openRecipe("B1")')
data["ingredients"].append(
    dict(data["ingredients"][0], id="external", name="External food")
)
data["recipes"].append(
    dict(data["recipes"][0], id="external_recipe", name="External recipe")
)
data["recipe_ingredients"].append(
    dict(
        data["recipe_ingredients"][0],
        recipe_id="external_recipe",
        ingredient_id="external",
    )
)
p.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
assert p.evaluate("refreshPending && !R.external_recipe")
p.evaluate("closeSheet()")
p.wait_for_function("!!R.external_recipe && !!I.external && !busy")
data["ingredients"][-1]["name"] = "External update"
p.evaluate("refresh()")
assert p.evaluate("I.external.name==='External update'")
assert p.evaluate("I.external && RD.X_external && E.X_external")
assert p.evaluate(
    "value({id:'external_recipe',servings:3}).k===3*value({id:'external_recipe',servings:1}).k"
)
assert p.evaluate("value(logs(current)[0]).k===678")
assert p.evaluate("typeof editLibraryRecipe==='undefined'")
p.on("dialog", lambda dialog: dialog.accept("Test copy"))
p.evaluate('openRecipe("B1",2)')
p.evaluate("saveBatch()")
assert p.evaluate("!!problem")
p.evaluate("refresh()")
assert len(save_ids) == 1
p.evaluate('openRecipe("B1",2)')
p.evaluate("saveBatch()")
assert len(save_ids) == 2 and save_ids[0] == save_ids[1]
assert p.evaluate("id=>same(defaultRows(id),defaultRows('B1'))", "R-" + save_ids[1])
p.evaluate("go('Recipes')")
assert p.evaluate(
    "Array.from(document.querySelectorAll('#recipeList .tag')).every(el=>/^[BLSD]$/.test(el.textContent))"
)
assert (
    p.locator(".recipe").filter(has_text="Test copy").locator(".tag").inner_text()
    == "B"
)
assert p.evaluate("recipeCode('L1')==='L'")
# Edit from the library, retain ID and old consumption, then reject a stale editor.
p.evaluate('openRecipe("B1")')
assert p.locator("#recipeName").count()==1
p.locator("#recipeName").fill("Updated yogurt bowl")
p.locator("#recipeInstructions").fill("Mix updated bowl.")
p.locator(".qty input").first.fill("2")
p.get_by_role("button",name="Save recipe",exact=True).click()
p.wait_for_function("!busy && R.B1[0]==='Updated yogurt bowl'")
assert p.evaluate("RD.B1.ingredients[0].quantity===2")
assert p.evaluate("RD.B1.instructions==='Mix updated bowl.'")
assert p.evaluate("value(logs(current)[0]).k===678")
p.evaluate('openRecipe("B1")')
p.locator("#recipeName").fill("Stale edit")
next(r for r in data["recipes"] if r["id"]=="B1")["name"]="Other client renamed"
p.get_by_role("button",name="Save recipe",exact=True).click()
p.wait_for_function("!busy && problem.includes('Recipe changed')")
p.evaluate("refresh()")
assert p.evaluate("R.B1[0]==='Other client renamed'")

with p.expect_download() as download:
    p.evaluate("exportData()")
exported = json.load(open(download.value.path()))
assert uid not in json.dumps(exported) and jwt not in json.dumps(exported)
p.evaluate("logout()")
p.wait_for_selector("#email")
assert p.evaluate("localStorage.getItem('mealplan-v1')") == backup
assert p.evaluate(
    "!account&&!db&&!committed&&!editor&&!Object.keys(I).length&&!state.favorites.length"
)
assert "External update" not in p.content()
assert p.evaluate("!JSON.stringify(localStorage).includes('External update')")
assert p.evaluate("!JSON.stringify(localStorage).includes('sb-')")
# Sign in as an unrelated owner with only the seeded catalog.
uid = str(uuid.uuid4())
jwt = (
    token({"alg": "HS256"})
    + "."
    + token({"sub": uid, "exp": int(time.time() + 3600)})
    + "."
    + token("mock2")
)
data["logs"] = []
data["aux_state"] = []
data["ingredients"].pop()
data["recipes"] = [
    r
    for r in data["recipes"]
    if r["id"] != "external_recipe" and not r["id"].startswith("R-")
]
data["recipe_ingredients"] = [
    x
    for x in data["recipe_ingredients"]
    if x["recipe_id"] in {r["id"] for r in data["recipes"]}
]
for rows in data.values():
    for row in rows:
        row["user_id"] = uid
requests.clear()
p.fill("#email", "second@example.org")
p.fill("#password", str(uuid.uuid4()))
p.click('button:has-text("Sign in")')
p.wait_for_function("!!db && !busy")
assert requests == ["GET"] * 9
assert p.evaluate(
    "!I.external&&!R.external_recipe&&!state.favorites.length&&!Object.keys(state.logs).length"
)
assert p.evaluate("localStorage.getItem('mealplan-v1')") == backup
p.evaluate("logout()")
p.wait_for_selector("#email")
p.evaluate("openLocal()")
assert p.evaluate("state.favorites.includes('B1')")
p.evaluate("data=>restoreLocal(data)", exported["data"])
assert p.evaluate("!!R.external_recipe && I.external.name==='External update'")
assert not errors, errors
b.close()
pw.stop()

print("passed")

