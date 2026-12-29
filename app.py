"""CW Trainer -- LAN-oriented training service."""
from __future__ import annotations

import json
import os
import random
import sqlite3
import string
from contextlib import contextmanager
from pathlib import Path
from typing import Literal
from uuid import uuid4

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field, model_validator

BASE = Path(__file__).parent
DB_PATH = Path(os.environ.get("CW_DB", str(BASE / "data" / "trainer.sqlite3")))
ORDER = "MKRSUAPTLOWI.NJEF0Y,VG5/Q9ZH38B?427C1D"
MORSE = dict(zip(string.ascii_uppercase, [
    ".-", "-...", "-.-.", "-..", ".", "..-.", "--.", "....", "..", ".---",
    "-.-", ".-..", "--", "-.", "---", ".--.", "--.-", ".-.", "...", "-",
    "..-", "...-", ".--", "-..-", "-.--", "--.."
]))
MORSE.update(dict(zip("0123456789", [
    "-----", ".----", "..---", "...--", "....-", ".....", "-....",
    "--...", "---..", "----."
])))
MORSE.update({".": ".-.-.-", ",": "--..--", "/": "-..-.", "?": "..--..",
              "=": "-...-", "+": ".-.-.", "-": "-....-", "@": ".--.-."})
MODES = ("receive", "send", "follow")
CATEGORIES = {"alphabet": string.ascii_uppercase, "numbers": string.digits,
              "symbols": ".,/?=+-@"}
MAX_LESSON = len(ORDER) - 1
WINDOW = 14
PASS = 0.90


class Settings(BaseModel):
    wpm: int = Field(default=20, ge=5, le=45)
    auto_speed: bool = False
    tone: int = Field(default=650, ge=300, le=1200)
    volume: int = Field(default=50, ge=0, le=100)
    auto_submit: bool = False
    gap_ms: int = Field(default=700, ge=250, le=2500)
    dit_key: str = Field(default="ControlLeft", min_length=1, max_length=40)
    dah_key: str = Field(default="ControlRight", min_length=1, max_length=40)
    rounds: Literal[10, 20, 30, 50, 100] = 20
    alphabet: bool = True
    numbers: bool = True
    symbols: bool = True
    scope: Literal["course", "learned", "free"] = "course"

    @model_validator(mode="after")
    def unique_keys(self):
        if self.dit_key == self.dah_key:
            raise ValueError("Dit and dah must use different keys")
        if not any((self.alphabet, self.numbers, self.symbols)):
            raise ValueError("Select at least one category")
        return self


class ProfileRequest(BaseModel):
    name: str = Field(min_length=1, max_length=50)


class SessionRequest(BaseModel):
    mode: Literal["receive", "send", "follow"]
    lesson: int = Field(ge=1, le=MAX_LESSON)
    settings: Settings


class AnswerRequest(BaseModel):
    index: int = Field(ge=0, le=99)
    answer: str = Field(max_length=20)


def course_pool(lesson: int, scope: str = "course") -> str:
    if scope == "free":
        return "".join(CATEGORIES.values())
    learned = ORDER[:lesson + 1]
    return learned[-WINDOW:] if scope == "course" else learned


def filtered_pool(lesson: int, settings: Settings) -> str:
    allowed = "".join(chars for name, chars in CATEGORIES.items()
                      if getattr(settings, name))
    return "".join(c for c in course_pool(lesson, settings.scope) if c in allowed)


def make_questions(pool: str, count: int, new: str | None) -> list[str]:
    # Every character gets one turn per deck; the new character gets extra practice.
    # Short sessions rotate over random subsets if the selected pool is larger.
    questions: list[str] = []
    while len(questions) < count:
        deck = list(pool)
        random.shuffle(deck)
        if new and new in pool and len(deck) > 1:
            deck.insert(random.randrange(min(len(deck) + 1, count - len(questions))), new)
        if questions and len(deck) > 1 and deck[0] == questions[-1]:
            deck[0], deck[1] = deck[1], deck[0]
        questions.extend(deck)
    return questions[:count]


@contextmanager
def db():
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    con = sqlite3.connect(DB_PATH, timeout=15)
    con.row_factory = sqlite3.Row
    con.execute("PRAGMA foreign_keys=ON")
    try:
        with con:
            yield con
    finally:
        con.close()


def init_db():
    with db() as con:
        con.executescript("""
        PRAGMA journal_mode=WAL;
        CREATE TABLE IF NOT EXISTS profiles (
          id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE,
          settings TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS progress (
          profile_id INTEGER NOT NULL REFERENCES profiles(id),
          mode TEXT NOT NULL, lesson INTEGER NOT NULL DEFAULT 1,
          mastered INTEGER NOT NULL DEFAULT 0,
          PRIMARY KEY(profile_id, mode));
        CREATE TABLE IF NOT EXISTS sessions (
          id TEXT PRIMARY KEY, profile_id INTEGER NOT NULL REFERENCES profiles(id),
          mode TEXT NOT NULL, lesson INTEGER NOT NULL, settings TEXT NOT NULL,
          questions TEXT NOT NULL, answers TEXT NOT NULL DEFAULT '[]',
          created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
          finished TEXT, advanced INTEGER NOT NULL DEFAULT 0);
        """)


def require_profile(con, pid):
    p = con.execute("SELECT * FROM profiles WHERE id=?", (pid,)).fetchone()
    if p is None:
        raise HTTPException(404, "Profile not found")
    return p


def profile_data(con, pid):
    p = require_profile(con, pid)
    progress = {row["mode"]: {"lesson": row["lesson"], "mastered": row["mastered"]}
                for row in con.execute("SELECT * FROM progress WHERE profile_id=?", (pid,))}
    stats = {mode: {"correct": 0, "attempts": 0, "sessions": 0,
                    "characters": {}} for mode in MODES}
    history = []
    for row in con.execute("SELECT * FROM sessions WHERE profile_id=? ORDER BY created DESC, rowid DESC", (pid,)):
        s = stats[row["mode"]]
        answers = json.loads(row["answers"])
        for a in answers:
            s["attempts"] += 1
            s["correct"] += a["correct"]
            entry = s["characters"].setdefault(a["character"], {"attempts": 0, "correct": 0})
            entry["attempts"] += 1
            entry["correct"] += a["correct"]
        if row["finished"]:
            s["sessions"] += 1
            if len(history) < 20:
                history.append({"mode": row["mode"], "lesson": row["lesson"],
                                "wpm": json.loads(row["settings"])["wpm"],
                                "scope": json.loads(row["settings"])["scope"],
                                "correct": sum(a["correct"] for a in answers),
                                "total": len(answers), "date": row["finished"]})
    return {"id": p["id"], "name": p["name"], "settings": Settings.model_validate_json(p["settings"]).model_dump(),
            "progress": progress, "stats": stats, "history": history}


app = FastAPI(title="CW Trainer", version="0.1.1")
init_db()
app.mount("/static", StaticFiles(directory=BASE / "static"), name="static")


@app.get("/")
def index():
    return FileResponse(BASE / "static" / "index.html")


@app.get("/api/health")
def health():
    with db() as con:
        con.execute("SELECT 1")
    return {"status": "ok"}


@app.get("/api/course")
def course():
    return {"order": ORDER, "max_lesson": MAX_LESSON, "window": WINDOW,
            "morse": MORSE, "categories": CATEGORIES, "pass_threshold": PASS}


@app.get("/api/profiles")
def profiles():
    with db() as con:
        return [dict(row) for row in con.execute("SELECT id, name FROM profiles ORDER BY name COLLATE NOCASE")]


@app.post("/api/profiles")
def create_profile(body: ProfileRequest):
    name = body.name.strip()
    if not name:
        raise HTTPException(422, "Enter a profile name")
    with db() as con:
        con.execute("INSERT OR IGNORE INTO profiles(name,settings) VALUES(?,?)",
                    (name, Settings().model_dump_json()))
        pid = con.execute("SELECT id FROM profiles WHERE name=? COLLATE NOCASE", (name,)).fetchone()[0]
        for mode in MODES:
            con.execute("INSERT OR IGNORE INTO progress(profile_id,mode) VALUES(?,?)", (pid, mode))
        return profile_data(con, pid)


@app.get("/api/profiles/{pid}")
def get_profile(pid: int):
    with db() as con:
        return profile_data(con, pid)


@app.put("/api/profiles/{pid}/settings")
def settings(pid: int, body: Settings):
    with db() as con:
        require_profile(con, pid)
        con.execute("UPDATE profiles SET settings=? WHERE id=?", (body.model_dump_json(), pid))
        return {"settings": body.model_dump()}


@app.post("/api/profiles/{pid}/sessions")
def start_session(pid: int, body: SessionRequest):
    pool = filtered_pool(body.lesson, body.settings)
    if not pool:
        raise HTTPException(422, "No characters match this lesson and category selection")
    new = ORDER[body.lesson] if body.settings.scope == "course" else None
    questions = make_questions(pool, body.settings.rounds, new)
    sid = uuid4().hex
    with db() as con:
        require_profile(con, pid)
        con.execute("INSERT INTO sessions(id,profile_id,mode,lesson,settings,questions) VALUES(?,?,?,?,?,?)",
                    (sid, pid, body.mode, body.lesson, body.settings.model_dump_json(), json.dumps(questions)))
        con.execute("UPDATE profiles SET settings=? WHERE id=?", (body.settings.model_dump_json(), pid))
    return {"id": sid, "question": questions[0], "total": len(questions), "pool": pool}


@app.post("/api/profiles/{pid}/sessions/{sid}/answer")
def answer(pid: int, sid: str, body: AnswerRequest):
    with db() as con:
        con.execute("BEGIN IMMEDIATE")
        row = con.execute("SELECT * FROM sessions WHERE id=? AND profile_id=?", (sid, pid)).fetchone()
        if row is None:
            raise HTTPException(404, "Session not found")
        questions, answers = json.loads(row["questions"]), json.loads(row["answers"])
        if body.index > len(answers) or body.index >= len(questions):
            raise HTTPException(409, "Answer out of order")
        config = Settings.model_validate_json(row["settings"])
        # Idempotent retry after a lost response.
        if body.index == len(answers):
            char = questions[body.index]
            expected = char if row["mode"] == "receive" else MORSE[char]
            response = body.answer.strip().upper()
            answers.append({"character": char, "expected": expected,
                            "answer": response, "correct": response == expected})
            con.execute("UPDATE sessions SET answers=? WHERE id=?", (json.dumps(answers), sid))
        result = answers[body.index]
        done = len(answers) == len(questions)
        correct = sum(a["correct"] for a in answers)
        passed = done and correct / len(questions) >= PASS
        advanced = bool(row["advanced"])
        if done and not row["finished"]:
            current = con.execute("SELECT * FROM progress WHERE profile_id=? AND mode=?",
                                  (pid, row["mode"])).fetchone()
            eligible = (config.scope == "course" and config.alphabet and config.numbers and config.symbols
                        and row["lesson"] == current["lesson"] and not current["mastered"])
            if passed and eligible:
                advanced = True
                con.execute("UPDATE progress SET lesson=?,mastered=? WHERE profile_id=? AND mode=?",
                            (min(MAX_LESSON, current["lesson"] + 1),
                             int(current["lesson"] == MAX_LESSON), pid, row["mode"]))
            if passed and config.auto_speed:
                p = require_profile(con, pid)
                current_settings = Settings.model_validate_json(p["settings"])
                # Do not clobber a newer speed choice from another tab.
                if current_settings.wpm == config.wpm and current_settings.auto_speed:
                    current_settings.wpm = min(45, config.wpm + 1)
                    con.execute("UPDATE profiles SET settings=? WHERE id=?",
                                (current_settings.model_dump_json(), pid))
            con.execute("UPDATE sessions SET finished=CURRENT_TIMESTAMP, advanced=? WHERE id=?",
                        (int(advanced), sid))
        return {"result": result, "answered": len(answers), "correct": correct,
                "total": len(questions), "done": done, "passed": passed, "advanced": advanced,
                "next": None if done else questions[len(answers)],
                "profile": profile_data(con, pid) if done else None}
