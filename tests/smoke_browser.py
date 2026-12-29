"""Optional local browser smoke test; run with an isolated running CW Trainer server."""
from playwright.sync_api import sync_playwright
import os

ROOT = os.getenv("CW_TEST_URL", "http://127.0.0.1:8765")

with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.getenv("CHROMIUM") or None,
                                args=["--no-sandbox","--autoplay-policy=no-user-gesture-required"])
    page = browser.new_page(viewport={"width":1440,"height":1050})
    errors = []
    page.on("pageerror",lambda e:errors.append(str(e)))
    page.goto(ROOT)
    page.locator("#profile-name").fill("Browser smoke")
    page.locator("#profile-form button").click()
    page.locator("#dashboard").wait_for(state="visible")
    page.screenshot(path="/tmp/cw-trainer-dashboard.png",full_page=True)
    morse = page.request.get(ROOT+"/api/course").json()["morse"]
    def start(mode):
        page.locator(f'[data-mode="{mode}"]').click()
        with page.expect_response(lambda r: r.url.endswith("/sessions") and r.request.method=="POST") as info:
            page.locator("#start").click()
        question = info.value.json()["question"]
        page.wait_for_function("document.getElementById('stage').textContent === 'YOUR TURN'",timeout=8000)
        return question
    def mark_correct(action):
        with page.expect_response(lambda r:r.url.endswith("/answer") and r.request.method=="POST") as info:
            action()
        assert info.value.json()["result"]["correct"], info.value.json()
        page.locator("#feedback").wait_for(state="visible")
    q=start("receive")
    mark_correct(lambda:page.keyboard.press(q))
    page.locator("#stop").click()
    page.wait_for_function("document.getElementById('stage').textContent === 'READY'")
    def paddle(q,dit="ControlLeft",dah="ControlRight"):
        for s in morse[q]:
            k=dit if s=="." else dah
            page.keyboard.down(k)
            page.keyboard.up(k)
            page.wait_for_timeout(250 if s=="-" else 140)
        page.keyboard.press("Enter")
    q=start("send")
    mark_correct(lambda:paddle(q))
    page.locator("#stop").click()
    page.locator("#dit-key").click()
    page.keyboard.press("BracketLeft")
    assert page.locator("#dit-key").inner_text()=="["
    page.locator("#dah-key").click()
    page.keyboard.press("BracketRight")
    q=start("follow")
    mark_correct(lambda:paddle(q,"BracketLeft","BracketRight"))
    page.locator("#stop").click()
    page.reload()
    page.locator("#dashboard").wait_for(state="visible")
    assert page.locator("#dit-key").inner_text()=="["
    assert not errors, errors
    page.set_viewport_size({"width":390,"height":844})
    page.screenshot(path="/tmp/cw-trainer-mobile.png",full_page=True)
    assert page.evaluate("document.documentElement.scrollWidth <= window.innerWidth")
    print("Browser smoke test passed: receive, send, follow, remapping, saved profile, mobile layout.")
    browser.close()
