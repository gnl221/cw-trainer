"""CW Trainer -- LAN-oriented training service."""
from __future__ import annotations

import json
import os
import random
import sqlite3
import string
from statistics import median
from contextlib import contextmanager
from pathlib import Path
from typing import Literal
from uuid import uuid4

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field, field_validator, model_validator
import bot

BASE = Path(__file__).parent
DB_PATH = Path(os.environ.get("CW_DB", str(BASE / "data" / "trainer.sqlite3")))
ORDER = "MKRSUAPTLOWI.NJEF0Y,VG5/Q9ZH38B?427C1D6X"
LEGACY_FINAL_LESSON = 37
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
ROLLING = 20


class Settings(BaseModel):
    wpm: int = Field(default=20, ge=5, le=45)
    auto_speed: bool = False
    adaptive: bool = False
    tone: int = Field(default=650, ge=300, le=1200)
    volume: int = Field(default=50, ge=0, le=100)
    auto_submit: bool = False
    gap_ms: int = Field(default=700, ge=250, le=2500)
    keying_mode: Literal["iambic_a", "iambic_b", "straight"] = "iambic_a"
    dit_key: str = Field(default="ControlLeft", min_length=1, max_length=40)
    dah_key: str = Field(default="ControlRight", min_length=1, max_length=40)
    rounds: Literal[25, 50, 75, 100, 150] = 25
    alphabet: bool = True
    numbers: bool = True
    symbols: bool = True
    scope: Literal["course", "learned", "free"] = "course"

    @field_validator("rounds", mode="before")
    @classmethod
    def legacy_rounds(cls, value):
        # Preserve old databases and historical sessions; questions remain unchanged.
        return 25 if value in (10, 20, 30) else value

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
    index: int = Field(ge=0, le=149)
    answer: str = Field(max_length=20)
    response_ms: int | None = Field(default=None, ge=0, le=86_400_000)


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
        CREATE TABLE IF NOT EXISTS bot_presets (
          id TEXT PRIMARY KEY, profile_id INTEGER NOT NULL REFERENCES profiles(id),
          name TEXT NOT NULL, base_url TEXT NOT NULL, model TEXT NOT NULL,
          api_key TEXT NOT NULL DEFAULT '',
          api_type TEXT NOT NULL DEFAULT 'auto', token_budget INTEGER NOT NULL DEFAULT 1024);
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
        CREATE TABLE IF NOT EXISTS stat_resets (
          profile_id INTEGER NOT NULL REFERENCES profiles(id),
          mode TEXT NOT NULL, after_rowid INTEGER NOT NULL,
          PRIMARY KEY(profile_id, mode));
        """)
        # Add connection options to old v0.7.0 databases without losing keys.
        columns = {row["name"] for row in con.execute("PRAGMA table_info(bot_presets)")}
        if "api_type" not in columns:
            con.execute("ALTER TABLE bot_presets ADD COLUMN api_type TEXT NOT NULL DEFAULT 'auto'")
        if "token_budget" not in columns:
            con.execute("ALTER TABLE bot_presets ADD COLUMN token_budget INTEGER NOT NULL DEFAULT 1024")
        # Operators who mastered the original 37 lessons have already passed D.
        # Unlock 6 (lesson 38) without resetting stats or other mode progress.
        # Only the old mastered state matches, so this is safe on every startup.
        con.execute("UPDATE progress SET lesson=?, mastered=0 WHERE lesson=? AND mastered=1",
                    (LEGACY_FINAL_LESSON + 1, LEGACY_FINAL_LESSON))


def require_profile(con, pid):
    p = con.execute("SELECT * FROM profiles WHERE id=?", (pid,)).fetchone()
    if p is None:
        raise HTTPException(404, "Profile not found")
    return p


def empty_stats():
    return {"correct": 0, "attempts": 0, "sessions": 0, "timed": 0,
            "response_total_ms": 0, "avg_ms": None, "characters": {},
            "recent_ms": [], "recent_accuracy": []}


def add_answer(stats, answer, rolling=False):
    """Lifetime accuracy counts; rolling speed uses the last 20 correct timed responses."""
    entry = stats["characters"].setdefault(answer["character"], {
        "attempts": 0, "correct": 0, "timed": 0, "response_total_ms": 0, "avg_ms": None,
        "recent_ms": [], "recent_accuracy": []})
    for target in (stats, entry):
        target["attempts"] += 1
        target["correct"] += int(answer["correct"])
        target["recent_accuracy"].append(int(answer["correct"]))
        target["recent_accuracy"] = target["recent_accuracy"][-ROLLING:]
        elapsed = answer.get("response_ms")
        if answer["correct"] and elapsed is not None:
            target["recent_ms"].append(elapsed)
            target["recent_ms"] = target["recent_ms"][-ROLLING:]
            if rolling:
                target["timed"] = len(target["recent_ms"])
                target["response_total_ms"] = sum(target["recent_ms"])
            else:
                target["timed"] += 1
                target["response_total_ms"] += elapsed
            target["avg_ms"] = target["response_total_ms"] / target["timed"]


def summarize_answers(answers, rolling=False):
    stats = empty_stats()
    for answer in answers:
        add_answer(stats, answer, rolling)
    return stats


def adaptive_weights(pool, mode, settings, history, comparison):
    """Use recent error rate, comparable speed and exploration of unfamiliar characters."""
    def adjusted(c):
        stat = comparison["characters"].get(c, {})
        if stat.get("timed", 0) < 3:
            return None
        ms = stat["avg_ms"]
        if mode != "receive":
            pattern = MORSE[c]
            units = sum(1 if symbol == "." else 3 for symbol in pattern) + len(pattern) - 1
            ms = max(0, ms - units * 1200 / settings.wpm)
        return ms

    speeds = {c: adjusted(c) for c in pool}
    known = sorted(v for v in speeds.values() if v is not None)
    reference = max(100, median(known)) if known else None
    weights = {}
    for c in pool:
        recent = history["characters"].get(c, {}).get("recent_accuracy", [])
        # A small prior makes one mistake less influential than repeated misses.
        error_rate = (len(recent) - sum(recent)) / (len(recent) + 3)
        unfamiliar = 1.5 * max(0, 5 - len(recent)) / 5
        slow = min(2, max(0, speeds[c] / reference - 1)) if reference and speeds[c] is not None else 0
        weights[c] = round(1 + 5 * error_rate + unfamiliar + slow, 3)
    return weights


def make_adaptive_questions(pool, count, weights):
    # Half the prompts come from balanced shuffled decks, half from weighted
    # sampling. Shuffle in short blocks for variety, allowing repetitions so
    # a weak character can receive extra practice even in a two-character pool.
    balanced = make_questions(pool, (count + 1) // 2, None)
    targeted = random.choices(list(pool), weights=[weights[c] for c in pool], k=count//2)
    result = []
    for i in range(0, len(balanced), 5):
        block = balanced[i:i+5] + targeted[i:i+5]
        random.shuffle(block)
        result.extend(block)
    return result


def visible_sessions(con, pid, mode=None):
    """A reset excludes earlier sessions without deleting data or course progress."""
    sql = """SELECT s.* FROM sessions s LEFT JOIN stat_resets r
           ON r.profile_id=s.profile_id AND r.mode=s.mode
           WHERE s.profile_id=? AND s.rowid>COALESCE(r.after_rowid,0)"""
    args = [pid]
    if mode is not None:
        sql += " AND s.mode=?"
        args.append(mode)
    return con.execute(sql + " ORDER BY s.rowid DESC", args)


def comparable(mode, first, second):
    # Compare like with like: keying method affects response time as well.
    return first["wpm"] == second["wpm"] and (
        mode == "receive" or (
            first.get("auto_submit", False) == second.get("auto_submit", False)
            and first.get("keying_mode", "iambic_a") == second.get("keying_mode", "iambic_a")))


def mode_baselines(con, pid, mode, settings):
    running, comparison = empty_stats(), empty_stats()
    for row in reversed(list(visible_sessions(con, pid, mode))):
        same = comparable(mode, settings, json.loads(row["settings"]))
        for answer in json.loads(row["answers"]):
            add_answer(running, answer, rolling=True)
            if same:
                add_answer(comparison, answer, rolling=True)
    return running, comparison


def profile_data(con, pid):
    p = require_profile(con, pid)
    progress = {row["mode"]: {"lesson": row["lesson"], "mastered": row["mastered"]}
                for row in con.execute("SELECT * FROM progress WHERE profile_id=?", (pid,))}
    stats = {mode: empty_stats() for mode in MODES}
    latest = {mode: None for mode in MODES}
    history = []
    rows = list(visible_sessions(con, pid))
    for row in rows:
        mode = row["mode"]
        answers = json.loads(row["answers"])
        config = json.loads(row["settings"])
        if answers and latest[mode] is None:
            latest[mode] = {"stats": summarize_answers(answers), "comparison": empty_stats(),
                            "wpm": config["wpm"], "auto_submit": config.get("auto_submit", False),
                            "keying_mode": config.get("keying_mode", "iambic_a"),
                            "adaptive": config.get("adaptive", False),
                            "lesson": row["lesson"], "complete": bool(row["finished"]),
                            "_id": row["id"]}
        if row["finished"] and len(history) < 20:
            history.append({"mode": mode, "lesson": row["lesson"], "wpm": config["wpm"],
                            "scope": config["scope"], "correct": sum(a["correct"] for a in answers),
                            "total": len(answers), "date": row["finished"]})
    for row in reversed(rows):
        mode = row["mode"]
        total = stats[mode]
        answers = json.loads(row["answers"])
        config = json.loads(row["settings"])
        last = latest[mode]
        for answer in answers:
            add_answer(total, answer, rolling=True)
            if last and row["id"] != last["_id"] and comparable(mode, last, config):
                add_answer(last["comparison"], answer, rolling=True)
        if row["finished"]:
            total["sessions"] += 1
    for last in latest.values():
        if last:
            del last["_id"]
    return {"id": p["id"], "name": p["name"], "settings": Settings.model_validate_json(p["settings"]).model_dump(),
            "progress": progress, "stats": stats, "latest": latest, "history": history}


app = FastAPI(title="CW Trainer", version="0.7.3")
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
            "morse": MORSE, "categories": CATEGORIES, "pass_threshold": PASS,
            "reference_extra": {":":"---...", ";":"-.-.-.", "'":".----.", '"':".-..-.",
                                "(":"-.--.", ")":"-.--.-", "!":"-.-.--", "&":".-...",
                                "_":"..--.-", "$":"...-..-"},
            "prosigns": {"AR":".-.-.", "BT":"-...-", "SK":"...-.-", "AS":".-...",
                         "KN":"-.--.", "HH":"........", "SOS":"...---..."}}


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


@app.post("/api/profiles/{pid}/stats/{mode}/reset")
def reset_stats(pid: int, mode: Literal["receive", "send", "follow"]):
    with db() as con:
        con.execute("BEGIN IMMEDIATE")
        require_profile(con, pid)
        watermark = con.execute("SELECT COALESCE(MAX(rowid),0) FROM sessions WHERE profile_id=? AND mode=?",
                                (pid, mode)).fetchone()[0]
        con.execute("""INSERT INTO stat_resets(profile_id,mode,after_rowid) VALUES(?,?,?)
                    ON CONFLICT(profile_id,mode) DO UPDATE SET after_rowid=excluded.after_rowid""",
                    (pid, mode, watermark))
        return profile_data(con, pid)


@app.post("/api/profiles/{pid}/sessions")
def start_session(pid: int, body: SessionRequest):
    pool = filtered_pool(body.lesson, body.settings)
    if not pool:
        raise HTTPException(422, "No characters match this lesson and category selection")
    new = ORDER[body.lesson] if body.settings.scope == "course" else None
    sid = uuid4().hex
    with db() as con:
        require_profile(con, pid)
        running, comparison = mode_baselines(con, pid, body.mode, body.settings.model_dump())
        weights = adaptive_weights(pool, body.mode, body.settings, running, comparison) if body.settings.adaptive else None
        questions = (make_adaptive_questions(pool, body.settings.rounds, weights)
                     if weights else make_questions(pool, body.settings.rounds, new))
        con.execute("INSERT INTO sessions(id,profile_id,mode,lesson,settings,questions) VALUES(?,?,?,?,?,?)",
                    (sid, pid, body.mode, body.lesson, body.settings.model_dump_json(), json.dumps(questions)))
        con.execute("UPDATE profiles SET settings=? WHERE id=?", (body.settings.model_dump_json(), pid))
    return {"id": sid, "question": questions[0], "total": len(questions), "pool": pool,
            "baseline": running, "comparison": comparison, "adaptive_weights": weights}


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
                            "answer": response, "correct": response == expected,
                            "response_ms": body.response_ms if response else None})
            con.execute("UPDATE sessions SET answers=? WHERE id=?", (json.dumps(answers), sid))
        result = answers[body.index]
        done = len(answers) == len(questions)
        correct = sum(a["correct"] for a in answers)
        passed = done and correct / len(questions) >= PASS
        advanced = bool(row["advanced"])
        if done and not row["finished"]:
            current = con.execute("SELECT * FROM progress WHERE profile_id=? AND mode=?",
                                  (pid, row["mode"])).fetchone()
            eligible = (not config.adaptive and config.scope == "course" and config.alphabet and config.numbers and config.symbols
                        and row["lesson"] == current["lesson"] and not current["mastered"])
            if passed and eligible:
                advanced = True
                con.execute("UPDATE progress SET lesson=?,mastered=? WHERE profile_id=? AND mode=?",
                            (min(MAX_LESSON, current["lesson"] + 1),
                             int(current["lesson"] == MAX_LESSON), pid, row["mode"]))
            if passed and config.auto_speed and not config.adaptive:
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
                "session_stats": summarize_answers(answers),
                "profile": profile_data(con, pid) if done else None}


def public_preset(row):
    return {key: row[key] for key in ("id", "name", "base_url", "model", "api_type", "token_budget")} | {"has_key": bool(row["api_key"])}


def require_preset(con, pid, preset_id):
    require_profile(con, pid)
    row = con.execute("SELECT * FROM bot_presets WHERE profile_id=? AND id=?", (pid, preset_id)).fetchone()
    if row is None:
        raise HTTPException(404, "Model connection not found")
    return row


@app.get("/api/profiles/{pid}/bot-presets")
def list_bot_presets(pid: int):
    with db() as con:
        require_profile(con, pid)
        return [public_preset(row) for row in con.execute(
            "SELECT * FROM bot_presets WHERE profile_id=? ORDER BY name COLLATE NOCASE, id", (pid,))]


@app.post("/api/profiles/{pid}/bot-presets")
def add_bot_preset(pid: int, body: bot.BotPreset):
    bot.endpoint(body.base_url,body.api_type)
    with db() as con:
        con.execute("BEGIN IMMEDIATE")
        require_profile(con, pid)
        if con.execute("SELECT COUNT(*) FROM bot_presets WHERE profile_id=?", (pid,)).fetchone()[0] >= 10:
            raise HTTPException(422, "Maximum 10 model connections per profile")
        ident = uuid4().hex
        con.execute("INSERT INTO bot_presets(id,profile_id,name,base_url,model,api_key,api_type,token_budget) VALUES(?,?,?,?,?,?,?,?)",
                    (ident,pid,body.name,body.base_url,body.model,body.api_key or "",body.api_type,body.token_budget))
        return public_preset(require_preset(con,pid,ident))


@app.put("/api/profiles/{pid}/bot-presets/{preset_id}")
def update_bot_preset(pid: int, preset_id: str, body: bot.BotPreset):
    bot.endpoint(body.base_url,body.api_type)
    with db() as con:
        previous = require_preset(con,pid,preset_id)
        # A saved credential cannot silently be forwarded to a changed URL.
        key = body.api_key if body.api_key is not None else (
            previous["api_key"] if previous["base_url"] == body.base_url else "")
        con.execute("UPDATE bot_presets SET name=?,base_url=?,model=?,api_key=?,api_type=?,token_budget=? WHERE id=? AND profile_id=?",
                    (body.name,body.base_url,body.model,key,body.api_type,body.token_budget,preset_id,pid))
        return public_preset(require_preset(con,pid,preset_id))


@app.delete("/api/profiles/{pid}/bot-presets/{preset_id}")
def delete_bot_preset(pid: int, preset_id: str):
    with db() as con:
        require_preset(con,pid,preset_id)
        con.execute("DELETE FROM bot_presets WHERE id=? AND profile_id=?", (preset_id,pid))
        return {"deleted": True}


@app.post("/api/profiles/{pid}/bot-presets/{preset_id}/turn")
def bot_turn(pid: int, preset_id: str, body: bot.BotTurn):
    with db() as con:
        preset = dict(require_preset(con,pid,preset_id))
    # Network generation must not hold a SQLite lock.
    result = {"text": bot.complete(preset,body,MORSE)}
    if body.mode == "qso":
        result["qso_complete"] = bot.qso_closed(body)
    return result
