"""Server-side OpenAI-compatible CW practice provider. No live radio access."""
from __future__ import annotations
import ipaddress
import json
import os
import re
import unicodedata
from urllib.parse import urlsplit
from urllib.request import Request, build_opener, HTTPRedirectHandler, ProxyHandler
from urllib.error import HTTPError, URLError
from typing import Literal
from pydantic import BaseModel, Field, field_validator
from fastapi import HTTPException

class BotPreset(BaseModel):
    name: str = Field(min_length=1, max_length=60)
    base_url: str = Field(min_length=1, max_length=500)
    model: str = Field(min_length=1, max_length=120)
    api_type: Literal["auto", "ollama", "openai"] = "auto"
    token_budget: int = Field(default=1024, ge=256, le=4096)
    # None retains a saved key on update; empty string explicitly clears it.
    api_key: str | None = Field(default=None, max_length=4096)

    @field_validator("name", "base_url", "model")
    @classmethod
    def clean(cls, value):
        if not value.strip():
            raise ValueError("A value is required")
        return value.strip()

    @field_validator("api_key")
    @classmethod
    def clean_key(cls, value):
        if value is not None and any(c in value for c in "\r\n"):
            raise ValueError("Invalid API key")
        return value.strip() if value is not None else None

class BotMessage(BaseModel):
    role: Literal["user", "assistant"]
    content: str = Field(max_length=1000)

class BotTurn(BaseModel):
    mode: Literal["qso", "ragchew", "test"]
    messages: list[BotMessage] = Field(default_factory=list, max_length=20)
    station: int = Field(default=0, ge=0, le=3)

def endpoint(base_url: str, api_type: str = "openai") -> str:
    """Default: loopback and private LAN IP literals only. Admin can allow hosts."""
    if any(c.isspace() or ord(c)<32 for c in base_url) or "\\" in base_url:
        raise HTTPException(422, "Invalid model URL")
    try:
        u = urlsplit(base_url)
        host = u.hostname
        port = u.port
    except ValueError:
        raise HTTPException(422, "Invalid model URL") from None
    if u.scheme not in ("http","https") or not host or u.username is not None or u.password is not None or u.query or u.fragment:
        raise HTTPException(422, "Use an HTTP(S) model base URL without credentials, query or fragment")
    allow = {h.strip().lower() for h in os.getenv("CW_BOT_ALLOWED_HOSTS", "").split(",") if h.strip()}
    local = host == "localhost"
    try:
        ip = ipaddress.ip_address(host)
        local = ip.is_loopback or any(ip in ipaddress.ip_network(net) for net in
                    ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "fc00::/7"))
    except ValueError:
        pass
    if not local and host.lower() not in allow:
        raise HTTPException(422, "Use a private LAN IP or configure CW_BOT_ALLOWED_HOSTS for this hostname")
    path = u.path.rstrip("/")
    if api_type == "auto":
        api_type = "ollama" if port == 11434 or path in ("/api", "/api/chat") else "openai"
    if api_type == "ollama":
        if path not in ("", "/v1", "/v1/chat/completions", "/api", "/api/chat"):
            raise HTTPException(422, "Use an Ollama host URL or /api/chat")
        return f"{u.scheme}://{u.netloc}/api/chat"
    if api_type != "openai":
        raise HTTPException(422, "Invalid model API type")
    if not path:
        path = "/v1"
    if path == "/v1":
        path += "/chat/completions"
    if path != "/v1/chat/completions":
        raise HTTPException(422, "Use the base URL ending in /v1 or /v1/chat/completions")
    return f"{u.scheme}://{u.netloc}{path}"

class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None

# Simulated identities, never live radio stations. A session uses one persona
# throughout a QSO, even after older conversation turns leave the context.
QSO_STATIONS = (
    ("KJ9RZ", "PAT", "MI"),
    ("N4QBX", "SAM", "TN"),
    ("W7LTX", "ALEX", "OR"),
    ("K2VPM", "JO", "VT"),
)
QSO_PROMPT = (
    "You are ONE simulated amateur radio CW operator. Your call is {call}, "
    "your name is {name}, your QTH is {qth}. The user is the other station. "
    "Reply ONLY as your station to their latest actual message. Never write their side. "
    "Keep your identity fixed. Use familiar CW abbreviations, 3 to 8 words, "
    "at most 48 characters. Exchange one or two details per turn: RST, NAME, QTH, WX, RIG. "
    "Examples: UR RST 579 NAME {name} K / QTH {qth} HW CPY? K / R RIG 20W K. "
    "If copy is garbled send PSE RPT K. Do not repeat CQ or give 73 or SK during the QSO. "
    "End your transmission with K. Plain ASCII CW text only, no labels or explanation."
)


def qso_closed(body: BotTurn) -> bool:
    return (body.mode == "qso" and bool(body.messages) and body.messages[-1].role == "user"
            and bool(re.search(r"(?<![A-Z0-9])(?:73|SK)(?![A-Z0-9])", body.messages[-1].content.upper())))


def short_qso_reply(reply):
    # Remove closing shorthand from active turns, and end at the first handoff.
    # The server owns the CQ and signoff, not the language model.
    words = []
    for word in reply.split():
        plain = word.strip(".,?=+-/@")
        if plain in ("K", "KN", "BK", "AR") or re.search(r"(?<![A-Z0-9])(?:73|SK)(?![A-Z0-9])", word):
            break
        if len(words) >= 7 or len(" ".join(words + [word, "K"])) > 48:
            break
        words.append(word)
    return " ".join(words + ["K"]) if words else "PSE RPT K"

RAG_PROMPT = (
    "You are a friendly simulated amateur radio operator for Morse-code ragchew practice. "
    "Reply to the user's decoded CW message in simple English or familiar CW abbreviations. "
    "Answer simple questions briefly and ask an occasional simple question. If the message "
    "is garbled, ask for a repeat. Do not claim you are on the air. Use 3 to 12 words, "
    "at most 100 characters, plain ASCII letters, digits and common punctuation. "
    "No markdown, explanation, role label, reasoning or emoji. Output only the transmitted words."
)

class NoFinalReply(Exception):
    """Model transport succeeded, but no playable answer was returned."""
    def __init__(self, reason, *, thinking=False):
        super().__init__(reason)
        self.thinking = thinking


def clean_reply(raw, morse, *, single_line=False):
    # Some compatible servers wrap actual text in typed content blocks.
    # Only explicit final text blocks are accepted, not thinking blocks.
    if isinstance(raw, list):
        raw = " ".join(block["text"] for block in raw
                       if isinstance(block, dict) and block.get("type") in ("text", "output_text")
                       and isinstance(block.get("text"), str))
    if not isinstance(raw, str):
        raise NoFinalReply("No final text")
    saw_thinking = bool(re.search(r"</?think(?:\s|>)", raw, flags=re.I))
    raw = re.sub(r"<think(?:\s[^>]*)?>.*?</think\s*>", "", raw, flags=re.S|re.I)
    if re.search(r"<think(?:\s|>)", raw, flags=re.I):
        raise NoFinalReply("Unfinished thinking", thinking=True)
    # A few templates emit a closing tag but omit the opening tag.
    if re.search(r"</think\s*>", raw, flags=re.I):
        raw = re.split(r"</think\s*>", raw, flags=re.I)[-1]
    if single_line:
        raw = next((line for line in raw.splitlines() if line.strip()), "")
    raw = unicodedata.normalize("NFKD", raw).encode("ascii", "ignore").decode().upper()
    raw = re.sub(r"(^|\n)\s*(ASSISTANT|BOT|OPERATOR)\s*:\s*", " ", raw)
    cleaned = " ".join("".join(c if c in morse else " " for c in raw).split())
    if len(cleaned) > 140:
        cleaned = cleaned[:140].rsplit(" ", 1)[0] or cleaned[:140]
    if not cleaned:
        raise NoFinalReply("No usable Morse text", thinking=saw_thinking)
    return cleaned


def fetch_completion(url, payload, headers):
    try:
        data = json.dumps(payload).encode()
        # No environment proxies or redirects; credentials only go to configured URL.
        with build_opener(ProxyHandler({}),NoRedirect()).open(Request(url,data=data,headers=headers),timeout=90) as res:
            raw=res.read(262145)
            if len(raw)>262144:
                raise HTTPException(502,"Model response exceeds size limit")
            result=json.loads(raw)
        if not isinstance(result, dict):
            raise ValueError("Invalid response")
        return result
    except HTTPError as exc:
        raise HTTPException(502, f"Model server returned HTTP {exc.code}. Check URL, API type, model and API key.") from None
    except (URLError, TimeoutError, OSError):
        raise HTTPException(502, "Cannot reach model server or request timed out. Check its address and listen port.") from None
    except (ValueError, TypeError):
        raise HTTPException(502, "Server did not return a compatible chat completion") from None


def read_completion(result, native):
    try:
        if native:
            message = result["message"]
            finish = result.get("done_reason")
            count = result.get("eval_count")
        else:
            choice = result["choices"][0]
            message = choice["message"]
            finish = choice.get("finish_reason")
            usage = result.get("usage") or {}
            count = usage.get("completion_tokens")
        if not isinstance(message, dict):
            raise TypeError("Invalid message")
        thinking = any(bool(message.get(field)) for field in
                       ("thinking","reasoning_content","reasoning","reasoning_details"))
        return message.get("content"), thinking, finish, count
    except (KeyError, IndexError, TypeError, AttributeError):
        raise HTTPException(502, "Server did not return a compatible chat completion. Check API type.") from None


def complete(preset, body: BotTurn, morse):
    if os.getenv("CW_BOT_ENABLED", "1") == "0":
        raise HTTPException(403, "Practice bot disabled by administrator")
    url = endpoint(preset["base_url"], preset.get("api_type", "auto"))
    native = url.endswith("/api/chat")
    system = RAG_PROMPT
    if body.mode == "qso":
        call, name, qth = QSO_STATIONS[body.station]
        if not body.messages:
            return f"CQ CQ DE {call} K"
        if body.messages[-1].role != "user" or not body.messages[-1].content.strip():
            raise HTTPException(422, "A QSO turn must end with your message")
        if qso_closed(body):
            return f"TNX FER QSO 73 DE {call} SK"
        system = QSO_PROMPT.format(call=call, name=name, qth=qth)
    if body.mode == "test":
        system = "Respond directly with TEST OK. No reasoning, explanation or other text."
    messages = [{"role":"system","content":system}]
    if body.mode == "test":
        messages.append({"role":"user","content":"Say TEST OK only."})
    else:
        messages.extend(m.model_dump() for m in body.messages)
        if not body.messages:
            messages.append({"role":"user","content":"Start a friendly short CW ragchew."})
        elif body.messages[-1].role != "user":
            raise HTTPException(422, "A ragchew turn must end with your message")
    headers={"Content-Type":"application/json","Accept":"application/json"}
    if preset["api_key"]:
        headers["Authorization"]="Bearer "+preset["api_key"]
    budget = preset.get("token_budget", 1024)
    # A final reply can be much shorter than its generation budget; the latter
    # includes reasoning tokens. Give one bounded retry for truncated thinking.
    for attempt in range(2):
        payload = {"model":preset["model"],"messages":messages,"stream":False}
        if native:
            payload.update({"think":False,"options":{"num_predict":budget,"temperature":0.65}})
        else:
            payload.update({"max_tokens":budget,"temperature":0.65})
        result = fetch_completion(url,payload,headers)
        content, thinking, finish, count = read_completion(result,native)
        try:
            reply = clean_reply(content,morse,single_line=body.mode == "qso")
            return short_qso_reply(reply) if body.mode == "qso" else reply
        except NoFinalReply as exc:
            thinking = thinking or exc.thinking
            exhausted = finish in ("length","max_tokens") or (isinstance(count,int) and count>=budget)
            if attempt==0 and (thinking or exhausted) and budget<4096:
                budget=min(4096,budget*2)
                continue
            details = []
            if thinking:
                details.append("the model returned thinking without a final answer")
            if exhausted:
                details.append("generation reached its token limit")
            if isinstance(count,int) and count>=0:
                details.append(f"{count} generated tokens")
            detail = " ("+"; ".join(details)+")" if details else ""
            tip = (" Try increasing the generation token budget or a non-thinking model."
                   if native else " For Ollama select Ollama native API; otherwise increase the generation token budget or use a non-thinking model.")
            raise HTTPException(502,"Model returned no usable Morse text"+detail+"."+tip) from None
