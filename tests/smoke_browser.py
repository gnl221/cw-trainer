"""Browser regression test; run with an isolated running CW Trainer server."""
from playwright.sync_api import sync_playwright, expect
import os
from uuid import uuid4

ROOT = os.getenv("CW_TEST_URL", "http://127.0.0.1:8765")

with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.getenv("CHROMIUM") or None,
                                args=["--no-sandbox","--autoplay-policy=no-user-gesture-required"])
    page = browser.new_page(viewport={"width":1440,"height":1050})
    errors = []
    page.on("pageerror",lambda e:errors.append(str(e)))
    page.goto(ROOT)
    page.locator("#profile-name").fill("Browser smoke "+uuid4().hex[:8])
    page.locator("#profile-form button").click()
    page.locator("#dashboard").wait_for(state="visible")
    morse = page.request.get(ROOT+"/api/course").json()["morse"]

    def start(mode):
        page.locator(f'[data-mode="{mode}"]').click()
        with page.expect_response(lambda r: r.url.endswith("/sessions") and r.request.method=="POST") as info:
            page.locator("#start").click()
        question = info.value.json()["question"]
        expect(page.locator("#stage")).to_have_text("YOUR TURN",timeout=8000)
        return question

    def mark_correct(action):
        with page.expect_response(lambda r:r.url.endswith("/answer") and r.request.method=="POST") as info:
            action()
        result=info.value.json()
        assert result["result"]["correct"], result
        assert result["result"]["response_ms"] is not None, result
        page.locator("#feedback").wait_for(state="visible")
        expect(page.locator("#session-average")).not_to_have_text("—")
        expect(page.locator("#running-average")).not_to_have_text("—")
        return result

    def stop():
        page.locator("#stop").click()
        expect(page.locator("#stage")).to_have_text("READY")

    def tap(symbol,dit="ControlLeft",dah="ControlRight"):
        key=dit if symbol=="." else dah
        page.keyboard.down(key)
        page.keyboard.up(key)

    def displayed(pattern):
        return pattern.replace(".","·").replace("-","−")

    # Receive remains immediate; a deliberate long break must not count.
    assert page.locator("#rounds option").all_text_contents()==["25","50","75","100","150"]
    q=start("receive")
    page.locator("#pause").click()
    expect(page.locator("#stage")).to_have_text("PAUSED")
    page.wait_for_timeout(2200)
    page.keyboard.press(q)
    expect(page.locator("#stage")).to_have_text("PAUSED")
    page.locator("#pause").click()
    expect(page.locator("#stage")).to_have_text("YOUR TURN")
    result=mark_correct(lambda:page.keyboard.press(q))
    assert result["result"]["response_ms"]<2000, result
    stop()

    # Reproduce the reported issue: multiple discrete paddle taps, including a
    # pause longer than the former 700ms timeout, must remain in the box.
    q=start("send")
    pattern=morse[q]
    for i,s in enumerate(pattern):
        tap(s)
        expect(page.locator("#morse-buffer")).to_have_text(displayed(pattern[:i+1]))
        if i==0:
            page.locator("#pause").click()
            expect(page.locator("#stage")).to_have_text("PAUSED")
            page.wait_for_timeout(1100)
            page.locator("#pause").click()
            expect(page.locator("#stage")).to_have_text("YOUR TURN")
            expect(page.locator("#morse-buffer")).to_have_text(displayed(pattern[:i+1]))
        page.wait_for_timeout(950)
        expect(page.locator("#stage")).to_have_text("YOUR TURN")
    mark_correct(lambda:page.keyboard.press("Space"))
    stop()

    # Follow mode: queue taps rapidly and hit Space immediately; grading must
    # wait until all queued tones have been processed.
    q=start("follow")
    def rapid_answer():
        for s in morse[q]:tap(s)
        page.keyboard.press("Space")
    mark_correct(rapid_answer)
    stop()

    # Alternate mappings and Enter still work; reserved Space cannot be a paddle.
    page.locator("#dit-key").click()
    page.keyboard.press("Space")
    expect(page.locator("#dit-key")).to_have_text("Press a key…")
    page.keyboard.press("BracketLeft")
    expect(page.locator("#dit-key")).to_have_text("[")
    page.locator("#dah-key").click()
    page.keyboard.press("BracketRight")
    q=start("send")
    def enter_answer():
        for s in morse[q]:tap(s,"BracketLeft","BracketRight")
        page.keyboard.press("Enter")
    mark_correct(enter_answer)
    stop()

    # Optional auto-submit remains available and can be stored.
    page.locator("#auto-submit").check()
    q=start("follow")
    def auto_answer():
        for s in morse[q]:tap(s,"BracketLeft","BracketRight")
    mark_correct(auto_answer)
    stop()
    page.reload()
    page.locator("#dashboard").wait_for(state="visible")
    expect(page.locator("#dit-key")).to_have_text("[")
    expect(page.locator("#auto-submit")).to_be_checked()
    # Profile timing survives reload. Reset only the chosen mode and leave
    # other response-time statistics and course progression intact.
    pid=page.locator("#profile-select").input_value()
    before=page.request.get(ROOT+"/api/profiles/"+pid).json()
    assert before["stats"]["receive"]["timed"]>=1
    assert before["stats"]["send"]["timed"]>=1
    assert before["stats"]["follow"]["timed"]>=1
    page.locator("#profile-stats").click()
    expect(page.locator("#stats-dialog")).to_be_visible()
    page.once("dialog",lambda dialog:dialog.accept())
    with page.expect_response(lambda r:r.url.endswith("/stats/receive/reset")) as info:
        page.locator('[data-reset-mode="receive"]').click()
    after=info.value.json()
    assert after["stats"]["receive"]["timed"]==0
    assert after["stats"]["send"]==before["stats"]["send"]
    assert after["stats"]["follow"]==before["stats"]["follow"]
    assert after["progress"]==before["progress"]
    expect(page.locator('[data-reset-mode="receive"]')).to_be_disabled()
    page.locator("#close-stats").click()
    # Adaptive mode reuses the selected pool and saves its toggle.
    page.locator("#auto-submit").uncheck()
    page.locator("#adaptive").check()
    expect(page.locator("#auto-speed")).to_be_disabled()
    expect(page.locator("#course-rule")).to_contain_text("Adaptive review")
    page.locator('[data-mode="send"]').click()
    with page.expect_response(lambda r:r.url.endswith("/sessions") and r.request.method=="POST") as info:
        page.locator("#start").click()
    result=info.value.json()
    assert set(result["adaptive_weights"])==set(result["pool"])
    expect(page.locator("#stage")).to_have_text("YOUR TURN")
    stop()
    page.locator("#adaptive").uncheck()
    # Make game inputs use mapped keys, including rapid queued taps.
    page.locator("#open-game").click()
    expect(page.locator("#game-dialog")).to_be_visible()
    expect(page.locator("#game-goal")).to_have_value("50")
    expect(page.locator("#game-dit-label")).to_have_text("[")
    page.locator("#game-goal").select_option("10")
    page.locator("#game-difficulty").select_option("relaxed")
    page.locator("#game-start").click()
    expect(page.locator("#game-command")).to_have_text("Select column")
    page.locator(".game-enemy").first.wait_for()
    page.locator("#game-pause").click()
    expect(page.locator("#game-command")).to_have_text("Paused")
    before_pos=page.locator(".game-enemy").first.get_attribute("style")
    page.wait_for_timeout(500)
    assert page.locator(".game-enemy").first.get_attribute("style")==before_pos
    page.locator("#game-pause").click()
    expect(page.locator("#game-command")).to_have_text("Select column")
    def game_key(char):
        for symbol in morse[char]:tap(symbol,"BracketLeft","BracketRight")
        page.keyboard.press("Space")
    for score in range(1,11):
        # Select a column containing an invader, then the lowest tile in that lane.
        column=page.locator(".game-enemy").first.locator("xpath=../..").get_attribute("data-column")
        game_key(column)
        expect(page.locator("#game-command")).to_have_text("Fire")
        enemy=page.locator(".game-enemy.target")
        char=enemy.get_attribute("data-enemy")
        game_key(char)
        expect(page.locator("#game-score")).to_have_text(f"{score} / 10",timeout=3000)
    expect(page.locator("#game-command")).to_have_text("Victory")
    expect(page.locator("#game-start")).to_have_text("Play again")
    page.locator("#close-game").click()
    expect(page.locator("#game-dialog")).not_to_be_visible()
    # Game activity must not change lesson statistics.
    game_after=page.request.get(ROOT+"/api/profiles/"+pid).json()
    assert game_after["stats"]==after["stats"], (game_after["stats"],after["stats"])
    page.set_viewport_size({"width":390,"height":844})
    page.locator("#open-game").click()
    expect(page.locator("#game-dialog")).to_be_visible()
    assert page.evaluate("document.getElementById('game-dialog').scrollWidth <= document.getElementById('game-dialog').clientWidth")
    page.locator("#close-game").click()
    assert not errors, errors
    page.set_viewport_size({"width":390,"height":844})
    assert page.evaluate("document.documentElement.scrollWidth <= window.innerWidth")
    print("Browser regression passed: receive, multi-element Send, pause retention, Space, rapid Follow, remapping, Enter, timed submit, pause/resume, per-mode timing persistence/reset, new session lengths, adaptive practice, Morse Invaders remapped paddles, pause, ten-hit win, mobile layout.")
    browser.close()
