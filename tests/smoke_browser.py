"""Browser regression test; run with an isolated running CW Trainer server."""
from playwright.sync_api import sync_playwright, expect
import os
import re
import json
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
    # The original lesson labels stay in place; 6 and X follow D.
    expect(page.locator("#lesson option")).to_have_count(39)
    expect(page.locator('#lesson option[value="37"]')).to_have_text("Lesson 37 · +D")
    expect(page.locator('#lesson option[value="38"]')).to_have_text("Lesson 38 · +6")
    expect(page.locator('#lesson option[value="39"]')).to_have_text("Lesson 39 · +X")
    expect(page.locator("#progress-metric")).to_have_text("1 / 39")
    for lesson,char in ((38,"6"),(39,"X")):
        page.locator("#lesson").select_option(str(lesson))
        expect(page.locator("#characters .new")).to_have_text(char)
    page.locator("#scope").select_option("learned")
    expect(page.locator("#characters .character")).to_have_count(40)
    page.locator("#scope").select_option("course")
    page.locator("#lesson").select_option("1")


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

    # Default Ctrl bindings: exercise real overlapping browser key events, then
    # emulate the driver/browser case where a new physical modifier is flagged
    # as repeat. It must remain an independent contact despite that flag.
    def control_edge(side, down, repeat=False, raw=None):
        page.evaluate("""args => document.dispatchEvent(new KeyboardEvent(
            args.down ? 'keydown' : 'keyup', {
                code: args.raw || 'Control' + args.side, key: 'Control',
                location: args.side === 'Left' ? 1 : 2, repeat: args.repeat,
                ctrlKey: true, bubbles: true, cancelable: true
            }))""", {"side":side,"down":down,"repeat":repeat,"raw":raw})
    page.locator("#test-paddles").click()
    expect(page.locator("#paddle-test-dialog")).to_be_visible()
    page.keyboard.down("ControlLeft")
    expect(page.locator("#test-dit-status")).to_have_text("Pressed")
    page.keyboard.down("ControlRight")
    expect(page.locator("#test-dah-status")).to_have_text("Pressed")
    expect(page.locator("#test-dit-status")).to_have_text("Pressed")
    page.keyboard.up("ControlRight")
    expect(page.locator("#test-dah-status")).to_have_text("Released")
    expect(page.locator("#test-dit-status")).to_have_text("Pressed")
    control_edge("Right",True,True,"ControlLeft") # normalize by modifier location
    expect(page.locator("#test-dah-status")).to_have_text("Pressed")
    expect(page.locator("#paddle-test-events tr").first).to_contain_text("Down")
    expect(page.locator("#paddle-test-events tr").first).to_contain_text("Yes")
    control_edge("Right",True,True)
    expect(page.locator("#paddle-test-events tr").first).to_contain_text("Held")
    control_edge("Right",False)
    page.keyboard.up("ControlLeft")
    expect(page.locator("#test-dit-status")).to_have_text("Released")
    expect(page.locator("#test-dah-status")).to_have_text("Released")
    page.locator("#close-paddle-test").click()

    page.locator("#wpm").fill("10")
    page.locator("#wpm").press("Tab")
    # Reproduce sustained dit, overlap dah, and release dah while dit remains.
    # The old frontend repeat filter drops the second key and fails this test.
    def overlap(buffer_id, dit_id=None, dah_id=None):
        control_edge("Left",True)
        expect(page.locator(buffer_id)).to_have_text(re.compile(r"^··+"))
        control_edge("Right",True,True)
        if dit_id:
            expect(page.locator(dit_id)).to_have_class(re.compile(r"pressed"))
            expect(page.locator(dah_id)).to_have_class(re.compile(r"pressed"))
        expect(page.locator(buffer_id)).to_contain_text("−·−",timeout=3000)
        control_edge("Right",False)
        expect(page.locator(buffer_id)).to_have_text(re.compile(r"−··+$"),timeout=3000)
        control_edge("Left",False)

    for method in ["iambic_a","iambic_b"]:
        page.locator("#keying-mode").select_option(method)
        page.locator("#open-free-send").click()
        expect(page.locator("#free-dit")).to_be_enabled()
        page.locator("#free-auto").uncheck()
        overlap("#free-buffer","#free-dit","#free-dah")
        page.locator("#free-clear").click()
        # Check the A/B tail on a quick squeeze released before the next element.
        control_edge("Left",True)
        control_edge("Right",True,True)
        control_edge("Right",False)
        control_edge("Left",False)
        page.keyboard.press("Space")
        expect(page.locator("#free-decoded")).to_have_text("E" if method=="iambic_a" else "A")
        page.locator("#close-free-send").click()

    page.locator("#keying-mode").select_option("iambic_a")
    # The same physical input tracker must route repeat-flagged overlaps in
    # graded lesson and game contexts, not only in free send.
    for lesson_mode in ["send","follow"]:
        start(lesson_mode)
        overlap("#morse-buffer","#dit-paddle","#dah-paddle")
        stop()
    page.locator("#open-game").click()
    page.locator("#game-start").click()
    expect(page.locator("#game-dit")).to_be_enabled()
    overlap("#game-buffer","#game-dit","#game-dah")
    page.locator("#close-game").click()
    page.locator("#wpm").fill("20")
    page.locator("#wpm").press("Tab")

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
    expect(page.locator("#victory-dialog")).to_be_visible()
    expect(page.locator("#victory-next")).to_contain_text("6 columns")
    page.keyboard.down("BracketLeft")
    expect(page.locator("#victory-dialog")).to_be_visible()
    page.keyboard.up("BracketLeft")
    expect(page.locator("#victory-dialog")).not_to_be_visible()
    expect(page.locator("#game-round")).to_have_text("2")
    expect(page.locator(".game-lane[data-column]")).to_have_count(6)
    expect(page.locator("#game-buffer")).to_have_text("—")
    page.locator("#close-game").click()
    expect(page.locator("#game-dialog")).not_to_be_visible()
    # Game activity must not change lesson statistics.
    game_after=page.request.get(ROOT+"/api/profiles/"+pid).json()
    assert game_after["stats"]==after["stats"], (game_after["stats"],after["stats"])
    # Free send: no course prompt or lesson statistics. Test both iambic
    # squeeze-release modes with remapped keys and valid/invalid decoding.
    page.locator("#wpm").fill("10")
    page.locator("#wpm").press("Tab")
    page.locator("#keying-mode").select_option("iambic_a")
    def open_free():
        page.locator("#open-free-send").click()
        expect(page.locator("#free-send-dialog")).to_be_visible()
        expect(page.locator("#free-dit")).to_be_enabled()
    def close_free():
        page.locator("#close-free-send").click()
        expect(page.locator("#free-send-dialog")).not_to_be_visible()
    def squeeze():
        page.keyboard.down("BracketLeft")
        page.keyboard.down("BracketRight")
        page.keyboard.up("BracketRight")
        page.keyboard.up("BracketLeft")
    open_free()
    expect(page.locator("#free-keying")).to_contain_text("Iambic A")
    page.locator("#free-auto").uncheck()
    squeeze()
    page.keyboard.press("Space")
    expect(page.locator("#free-decoded")).to_have_text("E")
    for symbol in "......":tap(symbol,"BracketLeft","BracketRight")
    page.keyboard.press("Enter")
    expect(page.locator("#free-decoded")).to_have_text("Invalid",timeout=5000)
    expect(page.locator("#free-transcript")).to_have_text("E[invalid]")
    page.locator("#free-reset").click()
    expect(page.locator("#free-decoded")).to_have_text("—")
    page.locator("#free-auto").check()
    for symbol in morse["?"]:tap(symbol,"BracketLeft","BracketRight")
    expect(page.locator("#free-decoded")).to_have_text("?",timeout=6000)
    close_free()

    page.locator("#keying-mode").select_option("iambic_b")
    open_free()
    expect(page.locator("#free-keying")).to_contain_text("Iambic B")
    squeeze()
    expect(page.locator("#free-decoded")).to_have_text("A",timeout=4000)
    close_free()

    # Straight key uses only the dit binding. At 10 WPM a dit unit is 120ms.
    page.locator("#keying-mode").select_option("straight")
    expect(page.locator("#dah-mapping")).not_to_be_visible()
    open_free()
    expect(page.locator("#free-dah")).not_to_be_visible()
    expect(page.locator("#free-dit-symbol")).to_have_text("KEY")
    tap("-","BracketLeft","BracketRight")  # ignored
    expect(page.locator("#free-buffer")).to_have_text("—")
    def straight_pattern(pattern,key="BracketLeft"):
        for symbol in pattern:
            page.keyboard.down(key)
            page.wait_for_timeout(100 if symbol=="." else 350)
            page.keyboard.up(key)
            page.wait_for_timeout(30)
    # Manual and automatic submission both work and key-down doesn't decode.
    page.locator("#free-auto").uncheck()
    page.keyboard.down("BracketLeft")
    page.wait_for_timeout(350)
    expect(page.locator("#free-buffer")).to_have_text("—")
    page.keyboard.up("BracketLeft")
    expect(page.locator("#free-buffer")).to_have_text("−")
    page.keyboard.press("Enter")
    expect(page.locator("#free-decoded")).to_have_text("T")
    page.locator("#free-auto").check()
    straight_pattern(".-")
    expect(page.locator("#free-decoded")).to_have_text("A")
    expect(page.locator("#free-transcript")).to_have_text("TA")
    # Close while held; no stray dash or stuck sidetone on the next open.
    page.keyboard.down("BracketLeft")
    close_free()
    page.keyboard.up("BracketLeft")
    open_free()
    expect(page.locator("#free-buffer")).to_have_text("—")
    straight_pattern(".")
    expect(page.locator("#free-decoded")).to_have_text("E")
    close_free()
    # Free-send practice did not create lesson attempts.
    free_after=page.request.get(ROOT+"/api/profiles/"+pid).json()
    assert free_after["stats"]==game_after["stats"]

    # Straight key also works in graded Send and Follow, with actual key lengths.
    q=start("send")
    expect(page.locator("#dah-paddle")).not_to_be_visible()
    page.keyboard.down("BracketLeft")
    page.wait_for_timeout(100)
    page.locator("#pause").click()
    page.keyboard.up("BracketLeft")
    page.locator("#pause").click()
    expect(page.locator("#morse-buffer")).to_have_text("—")
    def straight_answer():
        straight_pattern(morse[q])
        page.keyboard.press("Space")
    mark_correct(straight_answer)
    stop()
    page.locator("#auto-submit").check()
    q=start("follow")
    mark_correct(lambda:straight_pattern(morse[q]))
    stop()

    # Straight-key game accepts a column command and then an enemy command.
    page.locator("#auto-submit").uncheck()
    page.locator("#open-game").click()
    expect(page.locator("#game-dah")).not_to_be_visible()
    page.locator("#game-start").click()
    page.locator(".game-enemy").first.wait_for()
    column=page.locator(".game-enemy").first.locator("xpath=../..").get_attribute("data-column")
    straight_pattern(morse[column])
    page.keyboard.press("Space")
    expect(page.locator("#game-command")).to_have_text("Fire")
    char=page.locator(".game-enemy.target").get_attribute("data-enemy")
    straight_pattern(morse[char])
    page.keyboard.press("Space")
    expect(page.locator("#game-score")).to_have_text("1 / 10")
    page.locator("#close-game").click()
    page.reload()
    expect(page.locator("#dashboard")).to_be_visible()
    expect(page.locator("#keying-mode")).to_have_value("straight")
    expect(page.locator("#dit-key")).to_have_text("[")
    page.locator("#keying-mode").select_option("iambic_a")
    # Valid empty columns move without firing; invalid commands dock the ship.
    page.locator("#wpm").fill("20")
    page.locator("#wpm").press("Tab")
    page.locator("#open-game").click()
    page.locator("#game-difficulty").select_option("relaxed")
    page.locator("#game-start").click()
    page.locator(".game-enemy").first.wait_for()
    empty=page.locator(".game-lane[data-column]:not(:has(.game-enemy))").first.get_attribute("data-column")
    game_key(empty)
    expect(page.locator("#game-selected")).to_have_text(empty)
    expect(page.locator("#game-command")).to_have_text("Select column")
    game_key("?")
    expect(page.locator("#game-selected")).to_have_text("Dock")
    expect(page.locator(".game-dock")).to_have_class(re.compile("ship-here"))
    expect(page.locator("#game-command")).to_have_text("Select column")
    page.locator("#close-game").click()

    # River: real paddle command, moving board, pause and a missed jump.
    page.locator("#auto-submit").uncheck()
    stats_before_games=page.request.get(ROOT+"/api/profiles/"+pid).json()["stats"]
    page.locator("#open-river").click()
    page.locator("#river-levels").select_option("1")
    page.locator("#adventure-start").click()
    expect(page.locator("#adventure-dit")).to_be_enabled()
    expect(page.locator(".river-frog")).to_have_attribute("data-row","0")
    page.locator("#adventure-pause").click()
    pos=page.locator(".river-log").first.get_attribute("style")
    page.wait_for_timeout(400)
    assert page.locator(".river-log").first.get_attribute("style")==pos
    page.locator("#adventure-pause").click()
    page.locator(".river-spot.reachable").first.wait_for()
    char=page.evaluate("""() => {
        const frog=document.querySelector('.river-frog').getBoundingClientRect();
        return [...document.querySelectorAll('.river-spot.reachable')].sort((a,b)=>
            Math.abs(a.getBoundingClientRect().x-frog.x)-Math.abs(b.getBoundingClientRect().x-frog.x))[0].dataset.char;
    }""")
    game_key(char)
    expect(page.locator(".river-frog")).to_have_attribute("data-row","1")
    back=page.locator(".river-spot.backward").first.get_attribute("data-char")
    assert back not in page.locator(".river-spot.reachable").evaluate_all("(nodes)=>nodes.map(n=>n.dataset.char)")
    game_key(back)
    expect(page.locator(".river-frog")).to_have_attribute("data-row","0")
    game_key("?")
    expect(page.locator("#adventure-status")).to_contain_text("Back to the starting bank")
    expect(page.locator(".river-frog")).to_have_attribute("data-row","0")
    # Cross using closest highlighted destinations, including five safe bank spots.
    expect(page.locator(".river-bank").last.locator(".river-bank-spot")).to_have_count(5)
    rows=page.locator(".river-lane").count()
    for row in range(1,rows+2):
        page.locator(".river-spot.reachable").first.wait_for()
        char=page.evaluate("""() => {
            const frog=document.querySelector('.river-frog').getBoundingClientRect();
            return [...document.querySelectorAll('.river-spot.reachable')].sort((a,b)=>
                Math.abs(a.getBoundingClientRect().x-frog.x)-Math.abs(b.getBoundingClientRect().x-frog.x))[0].dataset.char;
        }""")
        game_key(char)
        expect(page.locator(".river-frog")).to_have_attribute("data-row",str(row))
    expect(page.locator("#victory-dialog")).to_be_visible()
    tap("-","BracketLeft","BracketRight")
    expect(page.locator("#adventure-dialog")).not_to_be_visible()
    expect(page.locator("#victory-dialog")).not_to_be_visible()

    # Maze: move five times using the visible legend, then verify rotation.
    page.locator("#open-maze").click()
    page.locator("#adventure-start").click()
    expect(page.locator(".maze-cell.player")).to_have_attribute("data-cell","0")
    old={d:page.locator(f'[data-direction="{d}"] strong').inner_text() for d in "NESW"}
    for i in range(5):
        current=page.locator(".maze-cell.player")
        index=int(current.get_attribute("data-cell"))
        classes=current.get_attribute("class")
        d,delta=next((d,delta) for d,delta,wall in [("N",-7,"wall-n"),("E",1,"wall-e"),("S",7,"wall-s"),("W",-1,"wall-w")] if wall not in classes)
        game_key(page.locator(f'[data-direction="{d}"] strong').inner_text())
        expect(page.locator(".maze-cell.player")).to_have_attribute("data-cell",str(index+delta))
    expect(page.locator("#adventure-status")).to_contain_text("Direction codes changed")
    for d in "NESW":
        assert page.locator(f'[data-direction="{d}"] strong').inner_text()!=old[d]
    game_key("?")
    expect(page.locator(".maze-cell.player")).to_have_attribute("data-cell","0")
    expect(page.locator("#adventure-status")).to_contain_text("back 5 moves")
    # Solve actual generated maze via visible walls to verify the victory modal.
    path=page.evaluate("""() => {
        const cells=[...document.querySelectorAll('.maze-cell')], n=Math.sqrt(cells.length);
        const queue=[[0,[]]],seen=new Set([0]);
        for(let i=0;i<queue.length;i++){
            const [index,path]=queue[i];if(index===cells.length-1)return path;
            for(const [d,delta,wall] of [['N',-n,'wall-n'],['E',1,'wall-e'],['S',n,'wall-s'],['W',-1,'wall-w']]){
                const next=index+delta;if(!cells[index].classList.contains(wall)&&!seen.has(next)){
                    seen.add(next);queue.push([next,[...path,d]]);
                }
            }
        }
    }""")
    for d in path:
        game_key(page.locator(f'[data-direction="{d}"] strong').inner_text())
        page.wait_for_function("document.getElementById('adventure-buffer').textContent==='—'")
    expect(page.locator("#victory-dialog")).to_be_visible()
    expect(page.locator("#victory-next")).to_contain_text("9 × 9")
    tap(".","BracketLeft","BracketRight")
    expect(page.locator(".maze-cell")).to_have_count(81)
    expect(page.locator("#adventure-buffer")).to_have_text("—")
    page.locator("#close-adventure").click()
    # Actual snake start, movement and pause in a new novice maze.
    page.locator("#open-maze").click()
    page.locator("#maze-difficulty").select_option("novice")
    page.locator("#adventure-start").click()
    expect(page.locator(".maze-cell.player")).to_have_attribute("data-cell","0")
    for i in range(3):
        current=page.locator(".maze-cell.player")
        index=int(current.get_attribute("data-cell"))
        classes=current.get_attribute("class")
        d,delta=next((d,delta) for d,delta,wall in [("N",-7,"wall-n"),("E",1,"wall-e"),("S",7,"wall-s"),("W",-1,"wall-w")] if wall not in classes)
        game_key(page.locator(f'[data-direction="{d}"] strong').inner_text())
        expect(page.locator(".maze-cell.player")).to_have_attribute("data-cell",str(index+delta))
    expect(page.locator(".maze-cell.snake")).to_have_attribute("data-cell","0")
    page.locator("#adventure-pause").click()
    page.wait_for_timeout(200)
    expect(page.locator(".maze-cell.snake")).to_have_attribute("data-cell","0")
    page.locator("#adventure-pause").click()
    expect(page.locator(".maze-cell.snake")).not_to_have_attribute("data-cell","0",timeout=7000)
    page.locator("#close-adventure").click()
    assert page.request.get(ROOT+"/api/profiles/"+pid).json()["stats"]==stats_before_games
    # Reference chart includes every existing lesson character and extra prosigns.
    page.locator("#open-reference").click()
    expect(page.locator("#morse-reference-dialog")).to_be_visible()
    expect(page.locator(".reference-cell")).to_have_count(61)
    page.locator("#close-reference").click()

    # The server connection store is real; stub only LLM replies for deterministic
    # timing and to avoid requiring a GPU/model in CI.
    page.locator("#open-bot").click()
    expect(page.locator("#bot-dialog")).to_be_visible()
    expect(page.locator("#bot-name")).to_be_enabled()
    page.locator("#bot-name").fill("Browser model")
    page.locator("#bot-url").fill("http://192.168.1.20:11434/v1")
    page.locator("#bot-model").fill("mock-cw")
    page.locator("#bot-api-type").select_option("ollama")
    page.locator("#bot-token-budget").fill("2048")
    page.locator("#bot-key").fill("test-key-not-real")
    page.locator("#bot-save").click()
    expect(page.locator("#bot-connection-status")).to_have_text("Connection saved.")
    expect(page.locator("#bot-key")).to_have_value("")
    expect(page.locator("#bot-api-type")).to_have_value("ollama")
    expect(page.locator("#bot-token-budget")).to_have_value("2048")
    assert "test-key-not-real" not in page.request.get(ROOT+"/api/profiles/"+pid+"/bot-presets").text()
    requests=[]
    def model_reply(route):
        body=route.request.post_data_json
        requests.append(body)
        closing=body["mode"]=="qso" and bool(body["messages"]) and body["messages"][-1]["content"]=="T"
        route.fulfill(status=200,json={"text":"E T" if body["mode"]!="test" else "TEST OK","qso_complete":closing})
    page.route("**/bot-presets/*/turn",model_reply)
    page.locator("#bot-test").click()
    expect(page.locator("#bot-connection-status")).to_contain_text("Connected")
    page.locator("#bot-mode").select_option("ragchew")
    page.locator("#bot-char-gap").fill("4")
    page.locator("#bot-word-gap").fill("20")
    page.locator("#bot-start").click()
    expect(page.locator("#bot-status")).to_contain_text("Key your reply",timeout=8000)
    tap(".","BracketLeft","BracketRight")
    expect(page.locator("#bot-draft")).to_have_text("E")
    tap("-","BracketLeft","BracketRight")
    expect(page.locator("#bot-draft")).to_have_text("ET")
    # Require an actual long silence, not an explicit space.
    page.wait_for_function("document.getElementById('bot-draft').textContent==='ET '")
    tap(".","BracketLeft","BracketRight")
    expect(page.locator("#bot-draft")).to_have_text("ET E")
    page.locator("#bot-show").uncheck()
    expect(page.locator("#bot-conversation")).not_to_be_visible()
    expect(page.locator("#bot-draft")).to_have_text("Decoded draft hidden")
    try:
        with page.expect_request(lambda r: "/bot-presets/" in r.url and r.url.endswith("/turn") and r.method=="POST",timeout=8000) as sent:
            page.keyboard.press("Enter")
        assert sent.value.post_data_json["messages"][-1]["content"]=="ET E",sent.value.post_data_json
    except Exception:
        print("BOT DEBUG",page.locator("#bot-status").inner_text(), page.locator("#bot-buffer").inner_text(), page.locator("#bot-draft").inner_text(), errors, requests)
        raise
    expect(page.locator("#bot-status")).to_contain_text("Key your reply",timeout=8000)
    page.locator("#bot-stop").click()
    expect(page.locator("#bot-json")).to_be_enabled()
    with page.expect_download() as info:page.locator("#bot-json").click()
    log=json.loads(info.value.path().read_text())
    assert [e["type"] for e in log["entries"]]==["bot","user","bot"],log
    user=log["entries"][1];assert user["text"]=="ET E" and len(user["marks"])==3,user
    assert any(e["type"]=="word" for e in user["events"])
    assert "test-key-not-real" not in json.dumps(log)
    with page.expect_download() as info:page.locator("#bot-download").click()
    assert "ET E" in info.value.path().read_text()
    page.locator("#bot-show").check()
    expect(page.locator(".bot-message.user")).to_contain_text("ET E")

    # Copy practice records the original, actual and objective copy match.
    page.locator("#bot-mode").select_option("qso")
    page.locator("#bot-copy").check()
    count=len(requests)
    page.locator("#bot-start").click()
    expect(page.locator("#bot-status")).to_contain_text("Key the transmission",timeout=8000)
    tap(".","BracketLeft","BracketRight")
    page.keyboard.press("Space")
    expect(page.locator("#bot-draft")).to_have_text("E")
    tap("-","BracketLeft","BracketRight")
    page.keyboard.press("Enter")
    expect(page.locator(".bot-message.copy")).to_contain_text("100% copy match")
    expect(page.locator("#bot-status")).to_contain_text("Key your reply",timeout=8000)
    assert len(requests)==count+1,requests
    tap(".","BracketLeft","BracketRight")
    page.keyboard.press("Enter")
    expect(page.locator("#bot-status")).to_contain_text("Key the transmission",timeout=8000)
    assert requests[-1]["messages"][-1]=={"role":"user","content":"E"},requests
    page.locator("#bot-stop").click()
    with page.expect_download() as info:page.locator("#bot-json").click()
    log=json.loads(info.value.path().read_text())
    copy=next(e for e in log["entries"] if e["type"]=="copy")
    assert copy["text"]==copy["expected"]=="E T" and copy["score"]["accuracy"]==100

    # Interactive QSO waits indefinitely; replies come from the actual paddle input.
    page.locator("#bot-copy").uncheck()
    count=len(requests)
    page.locator("#bot-start").click()
    expect(page.locator("#bot-status")).to_contain_text("Key your reply",timeout=8000)
    page.wait_for_timeout(2500)
    assert len(requests)==count+1,requests
    assert page.locator(".bot-message.bot").count()==1
    page.keyboard.press("Enter")  # Empty turn must not request anything.
    assert len(requests)==count+1
    tap(".","BracketLeft","BracketRight")
    page.keyboard.press("Enter")
    expect(page.locator("#bot-status")).to_contain_text("Key your reply",timeout=8000)
    assert requests[-1]["messages"][-1]=={"role":"user","content":"E"},requests
    assert requests[-1]["station"]==requests[-2]["station"]
    # Mock a closing response, then confirm no further requests until Next QSO.
    tap("-","BracketLeft","BracketRight")
    page.keyboard.press("Enter")
    expect(page.locator("#bot-status")).to_contain_text("QSO complete",timeout=8000)
    expect(page.locator("#bot-next-qso")).to_be_visible()
    count=len(requests)
    page.wait_for_timeout(2500)
    assert len(requests)==count
    page.locator("#bot-next-qso").click()
    expect(page.locator("#bot-status")).to_contain_text("Key your reply",timeout=8000)
    assert requests[-1]["messages"]==[] and requests[-1]["station"]!=requests[-2]["station"]
    page.locator("#bot-stop").click()
    expect(page.locator("#bot-download")).to_be_enabled()
    page.locator("#close-bot").click()
    page.unroute("**/bot-presets/*/turn",model_reply)
    assert page.request.get(ROOT+"/api/profiles/"+pid).json()["stats"]==stats_before_games
    page.set_viewport_size({"width":390,"height":844})
    page.locator("#open-game").click()
    expect(page.locator("#game-dialog")).to_be_visible()
    assert page.evaluate("document.getElementById('game-dialog').scrollWidth <= document.getElementById('game-dialog').clientWidth")
    page.locator("#close-game").click()
    open_free()
    assert page.evaluate("document.getElementById('free-send-dialog').scrollWidth <= document.getElementById('free-send-dialog').clientWidth")
    close_free()
    for game_button in ["#open-river","#open-maze"]:
        page.locator(game_button).click()
        expect(page.locator("#adventure-dialog")).to_be_visible()
        assert page.evaluate("document.getElementById('adventure-dialog').scrollWidth <= document.getElementById('adventure-dialog').clientWidth")
        page.locator("#close-adventure").click()
    page.locator("#open-reference").click()
    assert page.evaluate("document.getElementById('morse-reference-dialog').scrollWidth <= document.getElementById('morse-reference-dialog').clientWidth")
    page.locator("#close-reference").click()
    page.locator("#open-bot").click()
    expect(page.locator("#bot-start")).to_be_enabled()
    assert page.evaluate("document.getElementById('bot-dialog').scrollWidth <= document.getElementById('bot-dialog').clientWidth")
    page.locator("#close-bot").click()
    assert not errors, errors
    page.set_viewport_size({"width":390,"height":844})
    assert page.evaluate("document.documentElement.scrollWidth <= window.innerWidth")
    print("Browser regression passed: physical Ctrl overlap, repeat-flagged second paddle in all keying contexts, paddle diagnostics, receive, multi-element Send, pause retention, Space, rapid Follow, remapping, Enter, timed submit, pause/resume, per-mode timing persistence/reset, new session lengths, adaptive practice, Morse Invaders remapped paddles, pause, ten-hit win, Iambic A/B free send, invalid decode, auto/manual decode, straight key in free send, graded Send and Follow and Invaders, persistence, dock/empty column, paddle victory continuation/cancel, river backward and finish bank, maze rewind/size progression/snake, Morse reference, bot presets, ragchew timed words, hidden decode, log exports, QSO copy-before-reply, interactive turns, closing and next QSO, mobile layout.")
    browser.close()
