import os
import json
import tempfile
import string
import unittest
from pathlib import Path

_tmp = tempfile.TemporaryDirectory()
os.environ["CW_DB"] = str(Path(_tmp.name) / "test.sqlite3")
from fastapi.testclient import TestClient
from app import app, ORDER, MORSE, Settings, filtered_pool, MAX_LESSON, init_db, make_questions, db, summarize_answers, adaptive_weights, make_adaptive_questions

class TrainerTests(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(app)
        self.profile = self.client.post("/api/profiles",json={"name":self._testMethodName[:50]}).json()
        self.pid = self.profile["id"]

    def start(self, mode="receive", lesson=1, **settings):
        config = Settings(rounds=settings.pop("rounds", 25), **settings).model_dump()
        r = self.client.post(f"/api/profiles/{self.pid}/sessions",json={
            "mode":mode,"lesson":lesson,"settings":config})
        self.assertEqual(r.status_code,200,r.text)
        return r.json()

    def answer(self, sid, i, answer, response_ms=None):
        r = self.client.post(f"/api/profiles/{self.pid}/sessions/{sid}/answer",
                             json={"index":i,"answer":answer,"response_ms":response_ms})
        self.assertEqual(r.status_code,200,r.text)
        return r.json()

    def complete(self, mode, session, errors=0):
        question = session["question"]
        for i in range(session["total"]):
            result = self.answer(session["id"],i,
                "" if i<errors else (question if mode=="receive" else MORSE[question]))
            question=result["next"]
        return result

    def test_order_and_pools(self):
        self.assertEqual(MAX_LESSON,39)
        self.assertEqual(ORDER[:38],"MKRSUAPTLOWI.NJEF0Y,VG5/Q9ZH38B?427C1D")
        self.assertEqual(ORDER[38:],"6X")
        self.assertEqual(len(ORDER),len(set(ORDER)))
        self.assertEqual(set(ORDER),set(string.ascii_uppercase+string.digits+".,/?"))
        self.assertEqual(filtered_pool(1, Settings()),"MK")
        self.assertEqual(filtered_pool(12, Settings()),"MKRSUAPTLOWI.")
        self.assertEqual(len(filtered_pool(37, Settings())),14)
        self.assertEqual(len(filtered_pool(39, Settings())),14)
        self.assertTrue(filtered_pool(38, Settings()).endswith("6"))
        self.assertTrue(filtered_pool(39, Settings()).endswith("6X"))
        self.assertEqual(filtered_pool(39, Settings(scope="learned")),ORDER)
        self.assertTrue(all(c in MORSE for c in ORDER))
        self.assertEqual(MORSE["6"],"-....")
        self.assertEqual(MORSE["X"],"-..-")
        self.assertEqual(filtered_pool(1, Settings(scope="free", alphabet=False, symbols=False)),"0123456789")
        self.assertEqual(filtered_pool(1, Settings(scope="free", alphabet=False, numbers=False)),".,/?=+-@")
        self.assertIn("X",filtered_pool(1, Settings(scope="free")))

    def test_extend_old_course_without_resetting_progress(self):
        # Model an old profile with one mastered mode and two unfinished modes.
        with db() as con:
            con.execute("UPDATE progress SET lesson=37 WHERE profile_id=? AND mode IN ('receive','send')",(self.pid,))
            con.execute("UPDATE progress SET lesson=12 WHERE profile_id=? AND mode='follow'",(self.pid,))
        self.complete("receive",self.start(lesson=37))
        with db() as con:
            con.execute("UPDATE progress SET lesson=37,mastered=1 WHERE profile_id=? AND mode='receive'",(self.pid,))
        before=self.client.get(f"/api/profiles/{self.pid}").json()
        init_db();init_db()
        after=self.client.get(f"/api/profiles/{self.pid}").json()
        self.assertEqual(after["progress"]["receive"],{"lesson":38,"mastered":0})
        self.assertEqual(after["progress"]["send"],{"lesson":37,"mastered":0})
        self.assertEqual(after["progress"]["follow"],{"lesson":12,"mastered":0})
        for field in ("settings","stats","history","latest"):
            self.assertEqual(before[field],after[field])
        for mode,first in (("receive",38),("send",37)):
            for lesson in range(first,40):
                session=self.start(mode,lesson=lesson)
                with db() as con:
                    questions=json.loads(con.execute("SELECT questions FROM sessions WHERE id=?",(session["id"],)).fetchone()[0])
                self.assertIn(ORDER[lesson],questions)
                result=self.complete(mode,session)
                self.assertTrue(result["advanced"])
                self.assertEqual(result["profile"]["progress"][mode],{"lesson":min(lesson+1,39),"mastered":int(lesson==39)})
        init_db()
        self.assertEqual(self.client.get(f"/api/profiles/{self.pid}").json()["progress"]["receive"],{"lesson":39,"mastered":1})

    def test_receive_and_profile_persistence(self):
        s=self.start(auto_speed=True)
        r=self.complete("receive",s,errors=1)
        self.assertTrue(r["passed"])
        self.assertTrue(r["advanced"])
        self.assertEqual(r["correct"],24)
        self.assertEqual(r["profile"]["settings"]["wpm"],21)
        self.assertEqual(r["profile"]["progress"]["receive"]["lesson"],2)
        self.assertEqual(r["profile"]["progress"]["send"]["lesson"],1)
        reloaded=self.client.get(f"/api/profiles/{self.pid}").json()
        self.assertEqual(reloaded["stats"]["receive"]["attempts"],25)
        self.assertEqual(reloaded["history"][0]["correct"],24)
        self.assertEqual(self.client.post("/api/profiles",json={"name":self.profile["name"].upper()}).json()["id"],self.pid)

    def test_send_and_follow_independent(self):
        for m in ["send","follow"]:
            r=self.complete(m,self.start(m))
            self.assertTrue(r["passed"])
            self.assertEqual(r["profile"]["progress"][m]["lesson"],2)
        self.assertEqual(r["profile"]["progress"]["receive"]["lesson"],1)

    def test_filtered_and_free_do_not_advance(self):
        for kwargs in [{"numbers":False},{"scope":"free"},{"scope":"learned"}]:
            r=self.complete("receive",self.start(**kwargs))
            self.assertTrue(r["passed"])
            self.assertFalse(r["advanced"])
            self.assertEqual(r["profile"]["progress"]["receive"]["lesson"],1)

    def test_failure_and_idempotency(self):
        s=self.start()
        res=self.answer(s["id"],0,s["question"])
        retry=self.answer(s["id"],0,"?")
        self.assertEqual(res["result"],retry["result"])
        self.assertEqual(retry["answered"],1)
        for i in range(1,25):r=self.answer(s["id"],i,"")
        self.assertFalse(r["passed"])
        again=self.answer(s["id"],24,"")
        self.assertEqual(again["profile"]["stats"]["receive"]["attempts"],25)
        self.assertEqual(again["profile"]["stats"]["receive"]["sessions"],1)

    def test_invalid_settings_and_empty_pool(self):
        x=Settings().model_dump()
        x["dah_key"]="ControlLeft"
        r=self.client.put(f"/api/profiles/{self.pid}/settings",json=x)
        self.assertEqual(r.status_code,422)
        x=Settings(alphabet=False,symbols=False).model_dump()
        r=self.client.post(f"/api/profiles/{self.pid}/sessions",json={"mode":"send","lesson":1,"settings":x})
        self.assertEqual(r.status_code,422)

    def test_new_character_sampled_even_in_short_session(self):
        for _ in range(100):
            q=make_questions("MKRSUAPTLOWI.N",10,"N")
            self.assertIn("N",q)
            self.assertEqual(len(q),10)

    def test_mastery_at_final_lesson(self):
        with db() as con:
            con.execute("UPDATE progress SET lesson=? WHERE profile_id=? AND mode='receive'", (MAX_LESSON,self.pid))
        r=self.complete("receive",self.start(lesson=MAX_LESSON))
        self.assertTrue(r["profile"]["progress"]["receive"]["mastered"])
        self.assertEqual(r["profile"]["progress"]["receive"]["lesson"],MAX_LESSON)

    def test_legacy_profile_defaults_to_manual_submit(self):
        legacy=Settings().model_dump()
        del legacy["auto_submit"]
        legacy["rounds"]=20
        with db() as con:
            con.execute("UPDATE profiles SET settings=? WHERE id=?", (json.dumps(legacy),self.pid))
        existing=self.client.get(f"/api/profiles/{self.pid}").json()
        self.assertFalse(existing["settings"]["auto_submit"])
        self.assertEqual(existing["settings"]["rounds"],25)
        existing["settings"]["auto_submit"]=True
        r=self.client.put(f"/api/profiles/{self.pid}/settings",json=existing["settings"])
        self.assertEqual(r.status_code,200,r.text)
        updated=self.client.get(f"/api/profiles/{self.pid}").json()
        self.assertTrue(updated["settings"]["auto_submit"])

    def test_session_lengths_and_150th_answer(self):
        for rounds in (25, 50, 75, 100, 150):
            self.assertEqual(self.start(rounds=rounds)["total"], rounds)
        s=self.start(rounds=150)
        r=self.complete("receive",s)
        self.assertTrue(r["done"])
        self.assertEqual(r["answered"],150)
        self.assertEqual(r["correct"],150)

    def test_timing_and_mode_baselines(self):
        s=self.start("receive")
        q=s["question"]
        r=self.answer(s["id"],0,q,1200)
        self.assertEqual(r["session_stats"]["avg_ms"],1200)
        self.assertEqual(r["session_stats"]["characters"][q]["timed"],1)
        retry=self.answer(s["id"],0,q,7)
        self.assertEqual(retry["result"]["response_ms"],1200)
        r=self.answer(s["id"],1,"?",100)
        self.assertEqual(r["session_stats"]["avg_ms"],1200)
        self.assertEqual(r["result"]["response_ms"],100)
        r=self.answer(s["id"],2,"",900)
        self.assertIsNone(r["result"]["response_ms"])
        self.assertEqual(r["session_stats"]["timed"],1)
        same=self.start("receive")
        self.assertEqual(same["baseline"]["avg_ms"],1200)
        self.assertEqual(same["comparison"]["characters"][q]["avg_ms"],1200)
        self.assertIsNone(self.start("receive",wpm=25)["comparison"]["avg_ms"])
        self.assertIsNone(self.start("send")["baseline"]["avg_ms"])
        r=self.answer(same["id"],0,same["question"],600)
        p=self.client.get(f"/api/profiles/{self.pid}").json()
        self.assertEqual(p["stats"]["receive"]["avg_ms"],900)
        self.assertEqual(p["latest"]["receive"]["stats"]["avg_ms"],600)
        self.assertEqual(p["latest"]["receive"]["comparison"]["avg_ms"],1200)

    def test_manual_vs_auto_comparison(self):
        s=self.start("send")
        self.answer(s["id"],0,MORSE[s["question"]],900)
        self.assertEqual(self.start("send")["comparison"]["avg_ms"],900)
        self.assertIsNone(self.start("send",auto_submit=True)["comparison"]["avg_ms"])

    def test_reset_mode_preserves_progress_and_other_modes(self):
        s=self.start("receive")
        self.complete("receive",s)
        s2=self.start("send")
        self.answer(s2["id"],0,MORSE[s2["question"]],1500)
        r=self.client.post(f"/api/profiles/{self.pid}/stats/receive/reset",json={})
        self.assertEqual(r.status_code,200,r.text)
        p=r.json()
        self.assertEqual(p["progress"]["receive"]["lesson"],2)
        self.assertEqual(p["stats"]["receive"]["attempts"],0)
        self.assertIsNone(p["latest"]["receive"])
        self.assertEqual(p["stats"]["send"]["avg_ms"],1500)
        new=self.start("receive",lesson=2)
        self.assertIsNone(new["baseline"]["avg_ms"])
        self.answer(new["id"],0,new["question"],700)
        p=self.client.get(f"/api/profiles/{self.pid}").json()
        self.assertEqual(p["stats"]["receive"]["avg_ms"],700)

    def test_rolling_twenty_per_character_and_mode(self):
        # One-character pool from the first lesson: create a controlled history.
        s = self.start("receive", lesson=2, rounds=50)
        with db() as con:
            con.execute("UPDATE sessions SET questions=? WHERE id=?", (json.dumps(["M"]*50),s["id"]))
        for i in range(30):
            r = self.answer(s["id"], i, "M", (i+1)*100)
        self.assertEqual(r["session_stats"]["timed"],30)
        self.assertEqual(r["session_stats"]["avg_ms"],1550)
        self.answer(s["id"],30,"?",50)
        self.answer(s["id"],31,"M")
        p = self.client.get(f"/api/profiles/{self.pid}").json()
        stats=p["stats"]["receive"]
        self.assertEqual(stats["timed"],20)
        self.assertEqual(stats["avg_ms"],2050)
        self.assertEqual(stats["characters"]["M"]["recent_ms"],list(range(1100,3100,100)))
        self.assertEqual(stats["characters"]["M"]["recent_accuracy"].count(0),1)
        self.assertEqual(stats["attempts"],32)
        s2=self.start("receive")
        self.assertEqual(s2["baseline"]["avg_ms"],2050)
        self.assertEqual(s2["comparison"]["avg_ms"],2050)
        self.answer(s2["id"],0,s2["question"],3500)
        p2=self.client.get(f"/api/profiles/{self.pid}").json()
        self.assertEqual(p2["stats"]["receive"]["recent_ms"][-1],3500)
        self.assertEqual(p2["stats"]["receive"]["timed"],20)
        self.assertEqual(p2["stats"]["receive"]["avg_ms"],2170)
        self.assertEqual(p2["latest"]["receive"]["comparison"]["avg_ms"],2050)

    def test_adaptive_weights_and_balance(self):
        import random
        def sample(c, ms, correct=True):
            return {"character":c,"correct":correct,"response_ms":ms}
        answers=[sample("A",600)]*20+[sample("B",2000)]*20+[sample("C",800,False)]*20
        stats=summarize_answers(answers,rolling=True)
        weights=adaptive_weights("ABCD","receive",Settings(),stats,stats)
        self.assertGreater(weights["B"],weights["A"])
        self.assertGreater(weights["C"],weights["A"])
        self.assertGreater(weights["D"],weights["A"])
        random.seed(123)
        counts={c:0 for c in "ABCD"}
        for _ in range(100):
            q=make_adaptive_questions("ABCD",50,weights)
            self.assertEqual(len(q),50)
            self.assertEqual(set(q),set("ABCD"))
            self.assertTrue(all(q.count(c)>=6 for c in "ABCD"))
            for c in q: counts[c]+=1
        self.assertGreater(counts["C"],counts["A"])
        self.assertEqual(make_adaptive_questions("A",25,{"A":1}),["A"]*25)

    def test_adaptive_morse_length_and_comparison(self):
        def sample(c):
            units=sum(1 if x=="." else 3 for x in MORSE[c])+len(MORSE[c])-1
            return {"character":c,"correct":True,"response_ms":units*60+400}
        stats=summarize_answers([sample("E")]*20+[sample("0")]*20,rolling=True)
        weights=adaptive_weights("E0","send",Settings(),stats,stats)
        self.assertEqual(weights["E"],weights["0"])

    def test_adaptive_session_stored_and_does_not_advance(self):
        s=self.start("receive",adaptive=True,auto_speed=True)
        self.assertEqual(set(s["adaptive_weights"]),set("MK"))
        r=self.complete("receive",s)
        self.assertTrue(r["passed"])
        self.assertFalse(r["advanced"])
        self.assertEqual(r["profile"]["progress"]["receive"]["lesson"],1)
        self.assertEqual(r["profile"]["settings"]["wpm"],20)
        self.assertTrue(r["profile"]["settings"]["adaptive"])
        self.assertIsNone(self.start("receive",adaptive=False)["adaptive_weights"])
        self.assertEqual(self.start("send",adaptive=True)["adaptive_weights"],{"M":2.5,"K":2.5})

    def test_keying_mode_persistence_and_comparison(self):
        self.assertEqual(self.profile["settings"]["keying_mode"],"iambic_a")
        s=self.start("send",keying_mode="iambic_b")
        self.answer(s["id"],0,MORSE[s["question"]],900)
        p=self.client.get(f"/api/profiles/{self.pid}").json()
        self.assertEqual(p["settings"]["keying_mode"],"iambic_b")
        self.assertEqual(p["latest"]["send"]["keying_mode"],"iambic_b")
        self.assertEqual(self.start("send",keying_mode="iambic_b")["comparison"]["avg_ms"],900)
        self.assertIsNone(self.start("send",keying_mode="straight")["comparison"]["avg_ms"])
        self.assertIsNone(self.start("send",keying_mode="iambic_a")["comparison"]["avg_ms"])
        r=self.start("receive",keying_mode="straight")
        self.answer(r["id"],0,r["question"],500)
        self.assertEqual(self.start("receive",keying_mode="iambic_a")["comparison"]["avg_ms"],500)
        settings=Settings().model_dump();settings.pop("keying_mode")
        with db() as con:
            con.execute("UPDATE profiles SET settings=? WHERE id=?",(json.dumps(settings),self.pid))
        self.assertEqual(self.client.get(f"/api/profiles/{self.pid}").json()["settings"]["keying_mode"],"iambic_a")
        settings["keying_mode"]="invalid"
        self.assertEqual(self.client.put(f"/api/profiles/{self.pid}/settings",json=settings).status_code,422)

    def test_profile_isolation(self):
        s=self.start()
        other=self.client.post("/api/profiles",json={"name":"another"}).json()
        r=self.client.post(f"/api/profiles/{other['id']}/sessions/{s['id']}/answer",json={"index":0,"answer":"M"})
        self.assertEqual(r.status_code,404)

    def test_bot_presets_are_profile_scoped_and_keys_write_only(self):
        root=f"/api/profiles/{self.pid}/bot-presets"
        data={"name":"Ollama","base_url":"http://192.168.1.20:11434/v1","model":"test-model","api_key":"my-test-secret"}
        a=self.client.post(root,json=data)
        self.assertEqual(a.status_code,200,a.text)
        saved=a.json();self.assertTrue(saved["has_key"]);self.assertNotIn("api_key",saved)
        b=self.client.post(root,json={**data,"name":"Second","api_key":None}).json()
        self.assertNotEqual(saved["id"],b["id"])
        self.assertEqual(len(self.client.get(root).json()),2)
        self.assertNotIn("my-test-secret",self.client.get(root).text)
        self.assertNotIn("my-test-secret",self.client.get(f"/api/profiles/{self.pid}").text)
        other=self.client.post("/api/profiles",json={"name":"bot other profile"}).json()["id"]
        self.assertEqual(self.client.get(f"/api/profiles/{other}/bot-presets").json(),[])
        self.assertEqual(self.client.post(f"/api/profiles/{other}/bot-presets/{saved['id']}/turn",json={"mode":"test"}).status_code,404)
        self.assertEqual(self.client.delete(f"/api/profiles/{other}/bot-presets/{saved['id']}").status_code,404)
        url=root+"/"+saved["id"]
        self.assertTrue(self.client.put(url,json={**data,"api_key":None,"model":"updated"}).json()["has_key"])
        self.assertFalse(self.client.put(url,json={**data,"api_key":None,"base_url":"http://192.168.1.21:11434/v1"}).json()["has_key"])
        self.assertTrue(self.client.delete(url).json()["deleted"])
        self.assertEqual(len(self.client.get(root).json()),1)

    def test_bot_endpoint_policy(self):
        import bot
        from fastapi import HTTPException
        from unittest.mock import patch
        with patch.dict(os.environ,{"CW_BOT_ALLOWED_HOSTS":""}):
            self.assertEqual(bot.endpoint("http://192.168.4.2:11434"),"http://192.168.4.2:11434/v1/chat/completions")
            for url in ["http://169.254.169.254/v1","https://example.com/v1","file:///tmp/test","http://user:secret@127.0.0.1/v1","http://127.0.0.1/admin","http://127.0.0.1/v1?secret=x","http://127.0.0.1:99999/v1"]:
                with self.assertRaises(HTTPException):bot.endpoint(url)
        with patch.dict(os.environ,{"CW_BOT_ALLOWED_HOSTS":"ollama"}):
            self.assertEqual(bot.endpoint("http://ollama:11434/v1"),"http://ollama:11434/v1/chat/completions")

    def test_bot_real_http_completion_and_sanitization(self):
        from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
        from threading import Thread
        calls=[]
        class Handler(BaseHTTPRequestHandler):
            def do_POST(self):
                body=json.loads(self.rfile.read(int(self.headers["Content-Length"])))
                calls.append((self.path,self.headers.get("Authorization"),body))
                self.send_response(200);self.send_header("Content-Type","application/json");self.end_headers()
                self.wfile.write(json.dumps({"choices":[{"message":{"content":"<think>private reasoning</think> Hello, Greg! 73"}}]}).encode())
            def log_message(self,*args):pass
        server=ThreadingHTTPServer(("127.0.0.1",0),Handler)
        thread=Thread(target=server.serve_forever,daemon=True);thread.start()
        try:
            root=f"/api/profiles/{self.pid}/bot-presets"
            r=self.client.post(root,json={"name":"Test","base_url":f"http://127.0.0.1:{server.server_port}/v1","model":"local","api_key":"dummy-key"})
            url=root+"/"+r.json()["id"]+"/turn"
            for mode in ["qso","ragchew","test"]:
                result=self.client.post(url,json={"mode":mode,"messages":[{"role":"user","content":"HELLO"}]})
                self.assertEqual(result.status_code,200,result.text)
                self.assertEqual(result.json()["text"],"HELLO, GREG K" if mode=="qso" else "HELLO, GREG 73")
            for path,auth,body in calls:
                self.assertEqual(path,"/v1/chat/completions");self.assertEqual(auth,"Bearer dummy-key")
                self.assertEqual(body["model"],"local");self.assertFalse(body["stream"])
            self.assertIn("simulated",calls[0][2]["messages"][0]["content"])
            self.assertEqual(self.client.post(url,json={"mode":"ragchew","messages":[{"role":"assistant","content":"E"}]}).status_code,422)
            from unittest.mock import patch
            with patch.dict(os.environ,{"CW_BOT_ENABLED":"0"}):
                self.assertEqual(self.client.post(url,json={"mode":"test"}).status_code,403)
        finally:
            server.shutdown();server.server_close();thread.join()

    def test_ollama_native_disables_thinking_and_accepts_final_text(self):
        from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
        from threading import Thread
        calls=[]
        class Handler(BaseHTTPRequestHandler):
            def do_POST(self):
                body=json.loads(self.rfile.read(int(self.headers["Content-Length"])))
                calls.append((self.path,self.headers.get("Authorization"),body))
                self.send_response(200);self.send_header("Content-Type","application/json");self.end_headers()
                self.wfile.write(json.dumps({"message":{"content":"TEST OK","thinking":"DO NOT PLAY THIS"},"done":True,"done_reason":"stop","eval_count":4}).encode())
            def log_message(self,*args):pass
        server=ThreadingHTTPServer(("127.0.0.1",0),Handler)
        thread=Thread(target=server.serve_forever,daemon=True);thread.start()
        try:
            root=f"/api/profiles/{self.pid}/bot-presets"
            data={"name":"Qwen","base_url":f"http://127.0.0.1:{server.server_port}/v1","model":"qwen3.5:4b","api_type":"ollama","token_budget":1024,"api_key":"dummy"}
            r=self.client.post(root,json=data)
            self.assertEqual(r.status_code,200,r.text)
            self.assertEqual(r.json()["api_type"],"ollama")
            self.assertEqual(r.json()["token_budget"],1024)
            url=root+"/"+r.json()["id"]+"/turn"
            for mode in ["test","qso","ragchew"]:
                result=self.client.post(url,json={"mode":mode,"messages":[{"role":"user","content":"HELLO"}]})
                self.assertEqual(result.status_code,200,result.text)
                self.assertEqual(result.json(),{"text":"TEST OK K","qso_complete":False} if mode=="qso" else {"text":"TEST OK"})
            for path,auth,body in calls:
                self.assertEqual(path,"/api/chat");self.assertEqual(auth,"Bearer dummy")
                self.assertIs(body["think"],False);self.assertFalse(body["stream"])
                self.assertEqual(body["options"]["num_predict"],1024)
                self.assertEqual(body["model"],"qwen3.5:4b")
            self.assertEqual(self.client.post(root,json={**data,"token_budget":128}).status_code,422)
        finally:
            server.shutdown();server.server_close();thread.join()

    def test_qso_turns_identity_and_closing(self):
        from unittest.mock import patch
        import bot
        root=f"/api/profiles/{self.pid}/bot-presets"
        saved=self.client.post(root,json={"name":"QSO","base_url":"http://127.0.0.1:11434","model":"local"}).json()
        url=root+"/"+saved["id"]+"/turn"
        station=2
        call,name,qth=bot.QSO_STATIONS[station]
        body={"mode":"qso","station":station}
        with patch("bot.fetch_completion") as fetch:
            opening=self.client.post(url,json=body)
            self.assertEqual(opening.json(),{"text":f"CQ CQ DE {call} K","qso_complete":False})
            self.assertEqual(self.client.post(url,json={**body,"messages":[{"role":"assistant","content":opening.json()["text"]}]}).status_code,422)
            # An actual player turn is required; no synthetic next transmission.
            history=[{"role":"user","content":"Call CQ as your station."},
                     {"role":"assistant","content":opening.json()["text"]},
                     {"role":"user","content":"DE KF8EJM RST 579 K"}]
            fetch.assert_not_called()
            fetch.return_value={"message":{"content":"UR RST 559 NAME ALEX 73\nDE OTHER STATION K"}}
            reply=self.client.post(url,json={**body,"messages":history})
            self.assertEqual(reply.json(),{"text":"UR RST 559 NAME ALEX K","qso_complete":False})
            payload=fetch.call_args.args[1]
            self.assertEqual(payload["messages"][1:],history)
            for value in (call,name,qth):self.assertIn(value,payload["messages"][0]["content"])
            self.assertNotIn("Next simulated transmission",str(payload))
            history.extend([{"role":"assistant","content":reply.json()["text"]},{"role":"user","content":"TNX FER QSO 73 SK"}])
            end=self.client.post(url,json={**body,"messages":history})
            self.assertEqual(end.json(),{"text":f"TNX FER QSO 73 DE {call} SK","qso_complete":True})
            self.assertEqual(fetch.call_count,1)
        self.assertFalse(bot.qso_closed(bot.BotTurn(mode="qso",messages=[{"role":"user","content":"RST 573 DE K1SK"}])))
        for message in ("TNX 73", "SK", "73."):
            self.assertTrue(bot.qso_closed(bot.BotTurn(mode="qso",messages=[{"role":"user","content":message}])))
        for raw in ("A B C D E F G H I J K", "A VERY LONG MESSAGE ABOUT MANY WORDS AND MORE WORDS", "73 SK", "UR RST 559 K OTHER SIDE"):
            reply=bot.short_qso_reply(raw)
            self.assertLessEqual(len(reply),48);self.assertLessEqual(len(reply.split()),8)
            self.assertTrue(reply.endswith(" K"));self.assertNotIn("73",reply.split())

    def test_reasoning_only_retries_with_more_tokens_and_never_plays_reasoning(self):
        from unittest.mock import patch
        from fastapi import HTTPException
        import bot
        preset={"base_url":"http://127.0.0.1:1234/v1","model":"thinking-model","api_key":"","api_type":"openai","token_budget":1024}
        empty={"choices":[{"message":{"content":"","reasoning_content":"DO NOT PLAY"},"finish_reason":"length"}],"usage":{"completion_tokens":1024}}
        valid={"choices":[{"message":{"content":"TEST OK","reasoning_content":"DO NOT PLAY"},"finish_reason":"stop"}],"usage":{"completion_tokens":10}}
        with patch("bot.fetch_completion",side_effect=[empty,valid]) as fetch:
            self.assertEqual(bot.complete(preset,bot.BotTurn(mode="test"),MORSE),"TEST OK")
            self.assertEqual([c.args[1]["max_tokens"] for c in fetch.call_args_list],[1024,2048])
            self.assertNotIn("think",fetch.call_args.args[1])
        with patch("bot.fetch_completion",return_value=empty) as fetch:
            with self.assertRaises(HTTPException) as err:
                bot.complete(preset,bot.BotTurn(mode="test"),MORSE)
            self.assertIn("thinking without a final answer",err.exception.detail)
            self.assertIn("token limit",err.exception.detail)
            self.assertNotIn("DO NOT PLAY",err.exception.detail)
            self.assertEqual(fetch.call_count,2)
        native={"message":{"thinking":"DO NOT PLAY","content":None},"done_reason":"length","eval_count":1024}
        with patch("bot.fetch_completion",side_effect=[native,{"message":{"content":"OK"},"done_reason":"stop"}]) as fetch:
            self.assertEqual(bot.complete({**preset,"api_type":"ollama"},bot.BotTurn(mode="test"),MORSE),"OK")
            self.assertEqual([c.args[1]["options"]["num_predict"] for c in fetch.call_args_list],[1024,2048])
        self.assertEqual(bot.clean_reply("internal thought</think> TEST OK",MORSE),"TEST OK")
        self.assertEqual(bot.clean_reply([{"type":"reasoning","text":"DO NOT PLAY"},{"type":"text","text":"TEST OK"}],MORSE),"TEST OK")
        with self.assertRaises(bot.NoFinalReply):
            bot.clean_reply("<think>never finished",MORSE)
        with self.assertRaises(bot.NoFinalReply):
            bot.clean_reply("<think>finished but no answer</think>",MORSE)

    def test_bot_auto_api_and_legacy_preset_migration(self):
        import bot
        import app as trainer
        from unittest.mock import patch
        self.assertEqual(bot.endpoint("http://10.0.1.20:11434/v1","auto"),"http://10.0.1.20:11434/api/chat")
        self.assertEqual(bot.endpoint("http://10.0.1.20:11434/v1","openai"),"http://10.0.1.20:11434/v1/chat/completions")
        self.assertEqual(bot.endpoint("http://10.0.1.20:8081/api/chat","auto"),"http://10.0.1.20:8081/api/chat")
        with tempfile.TemporaryDirectory() as tmp, patch.object(trainer,"DB_PATH",Path(tmp)/"old.sqlite3"):
            with trainer.db() as con:
                con.execute("CREATE TABLE profiles(id INTEGER PRIMARY KEY,name TEXT UNIQUE,settings TEXT NOT NULL)")
                con.execute("INSERT INTO profiles VALUES(1,'Greg','{}')")
                con.execute("CREATE TABLE bot_presets(id TEXT PRIMARY KEY,profile_id INTEGER NOT NULL REFERENCES profiles(id),name TEXT NOT NULL,base_url TEXT NOT NULL,model TEXT NOT NULL,api_key TEXT NOT NULL DEFAULT '')")
                con.execute("INSERT INTO bot_presets VALUES('old',1,'Ollama','http://10.0.1.20:11434/v1','qwen3.5:4b','saved-key')")
            trainer.init_db();trainer.init_db()
            with trainer.db() as con:
                record=dict(con.execute("SELECT * FROM bot_presets WHERE id='old'").fetchone())
                self.assertEqual(record["api_type"],"auto");self.assertEqual(record["token_budget"],1024)
                self.assertEqual(record["api_key"],"saved-key")

    def test_reference_does_not_change_training_pool(self):
        data=self.client.get("/api/course").json()
        self.assertEqual(len(data["morse"]),44)
        self.assertEqual(data["prosigns"]["SK"],"...-.-")
        self.assertEqual(data["reference_extra"]["("],"-.--.")

if __name__ == "__main__":
    unittest.main()
