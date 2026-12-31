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

def endpoint(base_url: str) -> str:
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

QSO_PROMPT = (
    "You are a simulated amateur radio CW practice generator, not connected to any radio. "
    "Generate ONE short transmission at a time, alternating two fictional callsigns, "
    "with realistic CW abbreviations and varied topics, CQ, callsign, RST, name, QTH, rig, WX and 73. "
    "After a QSO ends start a new fictional QSO. Never include narration, markdown or labels. "
    "Use plain ASCII CW text, 6 to 18 words, at most 120 characters. "
    "Use letters, digits, spaces and common punctuation only. Output just the transmission."
)
RAG_PROMPT = (
    "You are a friendly simulated amateur radio operator for Morse-code ragchew practice. "
    "Reply to the user's decoded CW message in simple English or familiar CW abbreviations. "
    "Answer simple questions briefly and ask an occasional simple question. If the message "
    "is garbled, ask for a repeat. Do not claim you are on the air. Use 3 to 12 words, "
    "at most 100 characters, plain ASCII letters, digits and common punctuation. "
    "No markdown, explanation, role label, reasoning or emoji. Output only the transmitted words."
)

def clean_reply(raw, morse):
    if not isinstance(raw, str):
        raise HTTPException(502, "Model did not return text")
    raw = re.sub(r"<think>.*?</think>", "", raw, flags=re.S|re.I)
    if "<think>" in raw.lower():
        raise HTTPException(502, "Model returned unfinished reasoning; try a non-reasoning model")
    raw = unicodedata.normalize("NFKD", raw).encode("ascii", "ignore").decode().upper()
    raw = re.sub(r"(^|\n)\s*(ASSISTANT|BOT|OPERATOR)\s*:\s*", " ", raw)
    cleaned = " ".join("".join(c if c in morse else " " for c in raw).split())
    if len(cleaned) > 140:
        cleaned = cleaned[:140].rsplit(" ", 1)[0] or cleaned[:140]
    if not cleaned:
        raise HTTPException(502, "Model returned no usable Morse text")
    return cleaned

def complete(preset, body: BotTurn, morse):
    if os.getenv("CW_BOT_ENABLED", "1") == "0":
        raise HTTPException(403, "Practice bot disabled by administrator")
    url = endpoint(preset["base_url"])
    system = QSO_PROMPT if body.mode == "qso" else RAG_PROMPT
    messages = [{"role":"system","content":system}]
    if body.mode == "test":
        messages.append({"role":"user","content":"Say TEST OK only."})
    else:
        messages.extend(m.model_dump() for m in body.messages)
        if body.mode == "qso":
            messages.append({"role":"user","content":"Next simulated transmission."})
        elif not body.messages:
            messages.append({"role":"user","content":"Start a friendly short CW ragchew."})
        elif body.messages[-1].role != "user":
            raise HTTPException(422, "A ragchew turn must end with your message")
    data=json.dumps({"model":preset["model"],"messages":messages,"stream":False,
                     "max_tokens":128,"temperature":0.65}).encode()
    headers={"Content-Type":"application/json","Accept":"application/json"}
    if preset["api_key"]:
        headers["Authorization"]="Bearer "+preset["api_key"]
    try:
        # No environment proxies or redirects; credentials only go to configured URL.
        with build_opener(ProxyHandler({}),NoRedirect()).open(Request(url,data=data,headers=headers),timeout=90) as res:
            raw=res.read(262145)
            if len(raw)>262144:
                raise HTTPException(502,"Model response exceeds size limit")
            result=json.loads(raw)
        return clean_reply(result["choices"][0]["message"]["content"],morse)
    except HTTPError as exc:
        raise HTTPException(502, f"Model server returned HTTP {exc.code}. Check URL, model and API key.") from None
    except (URLError, TimeoutError, OSError):
        raise HTTPException(502, "Cannot reach model server or request timed out. Check its address and listen port.") from None
    except (ValueError, KeyError, IndexError, TypeError):
        raise HTTPException(502, "Server did not return a compatible chat completion") from None
