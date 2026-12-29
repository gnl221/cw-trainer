import os
import json
import tempfile
import unittest
from pathlib import Path

_tmp = tempfile.TemporaryDirectory()
os.environ["CW_DB"] = str(Path(_tmp.name) / "test.sqlite3")
from fastapi.testclient import TestClient
from app import app, ORDER, MORSE, Settings, filtered_pool, MAX_LESSON, make_questions, db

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
        self.assertEqual(MAX_LESSON,37)
        self.assertEqual(filtered_pool(1, Settings()),"MK")
        self.assertEqual(filtered_pool(12, Settings()),"MKRSUAPTLOWI.")
        self.assertEqual(len(filtered_pool(37, Settings())),14)
        self.assertTrue(all(c in MORSE for c in ORDER))
        self.assertEqual(filtered_pool(1, Settings(scope="free", alphabet=False, symbols=False)),"0123456789")
        self.assertIn("X",filtered_pool(1, Settings(scope="free")))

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

    def test_profile_isolation(self):
        s=self.start()
        other=self.client.post("/api/profiles",json={"name":"another"}).json()
        r=self.client.post(f"/api/profiles/{other['id']}/sessions/{s['id']}/answer",json={"index":0,"answer":"M"})
        self.assertEqual(r.status_code,404)

if __name__ == "__main__":
    unittest.main()
