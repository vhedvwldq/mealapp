"""Serve the real v0.2.4 PWA then switch the same origin to the review build."""

import json
import os
import subprocess
import tempfile
import threading
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from playwright.sync_api import sync_playwright


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(root), **kwargs)

    def log_message(self, *args):
        pass


with tempfile.TemporaryDirectory() as directory, sync_playwright() as pw:
    root = Path(directory)
    for path in [
        "index.html",
        "sw.js",
        "ingredients.json",
        "recipes.json",
        "meal-plan.json",
        "icon-192.png",
        "icon-512.png",
        "manifest.webmanifest",
    ]:
        (root / path).write_bytes(
            subprocess.check_output(["git", "show", "5739b8f:" + path])
        )
        os.utime(root / path, (1000000000, 1000000000))
    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    url = f"http://127.0.0.1:{server.server_port}/"
    engine = os.environ.get("ENGINE", "chromium")
    browser = getattr(pw, engine).launch(
        **({"executable_path": "/usr/bin/chromium"} if engine == "chromium" else {})
    )
    device = dict(pw.devices["iPhone 13"])
    device.pop("default_browser_type", None)
    page = browser.new_page(**device)
    page.set_default_timeout(4000)
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.goto(url)
    page.evaluate("navigator.serviceWorker.ready.then(()=>true)")
    page.wait_for_function("!!navigator.serviceWorker.controller")
    assert "mealplan-v024" in page.evaluate("caches.keys()")
    backup = json.dumps({"favorites": ["B1"]})
    page.evaluate("s=>localStorage.setItem('mealplan-v1',s)", backup)
    root = Path.cwd()
    page.evaluate(
        """async()=>{const reg=await navigator.serviceWorker.ready;
      const changed=new Promise(resolve=>navigator.serviceWorker.addEventListener('controllerchange',()=>resolve(true),{once:true}))
      await reg.update()
      return Promise.race([changed,new Promise((_,reject)=>setTimeout(()=>reject(Error("worker update timed out")),15000))])}"""
    )
    page.reload()
    page.wait_for_selector("#email")
    assert page.evaluate("caches.keys()") == ["mealplan-v040-r2"]
    paths = page.evaluate(
        "async()=> (await (await caches.open('mealplan-v040-r2')).keys()).map(r=>new URL(r.url).pathname)"
    )
    assert set(paths) == {
        "/",
        "/index.html",
        "/ingredients.json",
        "/recipes.json",
        "/meal-plan.json",
        "/icon-192.png",
        "/icon-512.png",
        "/manifest.webmanifest",
        "/cloud.js",
        "/sync.js",
        "/vendor/supabase.js",
    }
    assert (
        page.evaluate(
            'document.querySelector("meta[name=apple-mobile-web-app-capable]").content'
        )
        == "yes"
    )
    page.context.set_offline(True)
    page.reload()
    page.wait_for_selector("#email")
    page.evaluate("openLocal()")
    assert "Version 0.4.0" in page.inner_text("body")
    assert page.evaluate("localStorage.getItem('mealplan-v1')") == backup
    assert not errors, errors
    browser.close()
    server.shutdown()
    print(engine, "v0.2.4 upgrade, offline shell and backup passed")
