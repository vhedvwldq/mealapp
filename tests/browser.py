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
    if table == "log_recipe_v033":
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
        rows.append(row)
        return route.fulfill(json=[row], status=201)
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
assert p.evaluate("!state.favorites.length")
assert p.evaluate("!problem")
assert p.evaluate("!!db")
assert all(not data[t] for t in ["logs", "extras", "plans", "aux_state"])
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
for name in ["Week", "Shop", "Recipes", "Today", "More"]:
    p.evaluate('go("' + name + '")')
p.evaluate("toggleLog(0)")
assert not data["logs"]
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
with p.expect_download() as download:
    p.evaluate("exportData()")
exported = json.load(open(download.value.path()))
assert uid not in json.dumps(exported) and jwt not in json.dumps(exported)
p.evaluate("logout()")
p.wait_for_selector("#email")
assert p.evaluate("localStorage.getItem('mealplan-v1')") == backup
p.evaluate("openLocal()")
assert p.evaluate("state.favorites.includes('B1')")
p.evaluate("data=>restoreLocal(data)", exported["data"])
assert p.evaluate("!!R.external_recipe && I.external.name==='External update'")
assert not errors, errors
b.close()
pw.stop()

print("passed")
