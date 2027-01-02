# CW Trainer

A self-hosted, keyboard- and USB-paddle-compatible Morse code trainer for amateur radio.
Built with Python, FastAPI, SQLite and browser-native JavaScript/Web Audio. No cloud
service, sound-card server, external JavaScript service or account provider is required.

**v0.7.3 alpha** — complete alphabet and digits in the 39-lesson course.

## Features

| Mode | Prompt | Response |
| --- | --- | --- |
| Receive | Character played as Morse audio | Type the decoded character |
| Send | Displayed character | Use dit and dah paddles |
| Follow | Character played as Morse audio | Reproduce the sequence with the paddles |

The default paddle assignments match the KF8EJM USB Key (QMK HID keyboard) and
POTACAT-compatible bindings: **Left Ctrl = dit** and **Right Ctrl = dah**.
The browser distinguishes these via the physical keyboard event `code`, not the
generic `Control` key name. Both mappings are configurable independently. Click
a mapping and press a new key, or Reset to restore defaults. Space, Enter, Backspace, Escape and Tab are
reserved, and some OS/browser shortcuts cannot be captured reliably; ordinary
keys such as brackets are good alternatives.

- Local audio synthesis, adjustable character speed (5–45 WPM, default 20),
  tone (300–1200 Hz, default 650), and volume.
- Select Iambic A, Iambic B or straight-key input in Keyer settings. Paddle taps
  create a full element; held paddles repeat and a dual-paddle squeeze alternates.
  Rapid isolated taps remain queued. Iambic B adds an opposite element after
  squeeze release; A stops after the current element.
- Press Space or Enter to submit a complete paddle character (default). Queued taps
  finish before grading. Optional auto-submit after a configurable pause can be
  enabled per profile. Backspace clears the buffer. On-screen paddle buttons also work.
- Character sequence, independent lesson progression for all three modes,
  per-character accuracy and response speed. Session length: 25, 50, 75, 100 or 150.
- Optional automatic speed increase (+1 WPM after a completed session with at
  least 90% accuracy, max 45 WPM).
- Lesson practice, cumulative review, and unrestricted free practice. Alphabet,
  number and symbol checkboxes apply to the selected pool.
- Persistent named profiles without passwords. Each answer is stored as it is
  submitted; an interrupted session counts toward accuracy but doesn't advance
  the course. Completed sessions appear in history.
- SQLite data survives container restarts when /data is mapped.

## Course

The published 37 video titles in [VU2HRF's variation of the Koch method](https://www.youtube.com/playlist?list=PLFIhpOnB4DYXRKJwFFkTlidVilOdIEH_T)
provide the original character introduction sequence. CW Trainer adds 6 and X
as lessons 38 and 39:

```
M K R S U A P T L O W I . N J E F 0 Y , V G 5 / Q 9 Z H 3 8 B ? 4 2 7 C 1 D 6 X
```

This app implements the *character introduction order*, not a recreation of the videos.
It normalizes the inconsistent rolling pools in the titles to the latest 14 introduced
characters (the initial pool starts with M and K). The new character is sampled twice
per shuffled deck where applicable. The course defaults to 20 WPM from the course
description; video-specific timing has not been measured. Custom exercises are
randomized rather than copied from the videos.

A full lesson session with all three categories enabled and at least 90% accuracy
advances the selected mode's current lesson. Other lessons can be selected manually
for practice without advancing it. Progress in one mode does not change another.
Cumulative review, free practice and adaptive practice never advance the course.
The 39 graded lessons now introduce every letter and digit, plus . , / ?.
Free practice also includes the additional symbols (= + - @). Existing
lesson numbers are unchanged; modes that mastered the old 37-lesson course
resume at lesson 38 without losing statistics or history. Auto-speed can
apply to any passed non-adaptive session.

## Quick start: Docker from source

Requires Docker with the Compose plugin. From the project directory:

```bash
docker compose up -d --build
```

Open `http://SERVER_IP:8080` in a browser on the PC where your USB paddle is plugged in.
The server does not require the paddle to be connected to it.

## GitHub Container Registry

Repository intended for publication: https://github.com/gnl221/cw-trainer

The included GitHub Actions workflow runs Python and JavaScript unit tests, then
builds and publishes an image for AMD64 and ARM64 on pushes to main or version tags.
Once the workflow has completed and the package is made public (or the host is
authenticated for a private package), deploy it with:

```bash
docker run -d \
  --name cw-trainer \
  --restart unless-stopped \
  -p 8080:8080 \
  -v ./cw-trainer-data:/data \
  ghcr.io/gnl221/cw-trainer:latest
```

Or from the repository:

```bash
docker compose -f compose.ghcr.yaml up -d
```

Update without deleting your database:

```bash
docker compose -f compose.ghcr.yaml pull
docker compose -f compose.ghcr.yaml up -d
```

For a private image, authenticate Docker to ghcr.io using a token with read:packages.
Keep the token out of compose files and source control. GitHub packages can be
private even when the source repository is public; set package visibility explicitly.

## Unraid

Once the GHCR image is available:

1. In the Docker tab choose Add Container.
2. Name: `cw-trainer`
3. Repository: `ghcr.io/gnl221/cw-trainer:latest`
4. Network type: Bridge
5. Add port: container 8080, host 8080 (choose another free host port if necessary), TCP.
6. Add path: container `/data`, host `/mnt/user/appdata/cw-trainer`, read/write.
7. Enable autostart if desired. Apply.

Open `http://UNRAID_IP:8080` from your network. For a container built locally
before publication, use the same port and path mapping with the local image.

## Run without Docker

Python 3.12 is recommended.

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
uvicorn app:app --host 0.0.0.0 --port 8080
```

By default the database is saved to `data/trainer.sqlite3`. Set the `CW_DB`
environment variable to choose a different path. The health endpoint is
`/api/health`; OpenAPI documentation is exposed at `/docs`.

## Practice

1. Create a profile with a name or call sign.
2. Choose **Receive**, **Send**, or **Follow**.
3. Set a lesson or choose cumulative/free practice; select desired categories.
4. Adjust WPM, tone, volume and keys, then click **Start session**.
5. For receive, type the character after hearing it. For send, key the displayed
   character. For follow, listen, then key its exact pattern. Press Space or Enter
   to submit once you have entered the complete character.
6. Review accuracy; the next prompt appears automatically, or click Next.
   Replay and Skip are available. Skips count as incorrect. Replay doesn't
   penalize a response. Audio starts only after a user gesture.

The browser must have focus to receive keyboard events. Audio and keying are
performed locally, so the server connection is not used for individual elements.
Manual submission is the default, so you can take as long as needed between
elements. The optional timed-submit pause is independent of WPM. The alpha scores the sequence of elements, not the
accuracy of your hand-keyed timing. Browser timers and USB device polling can
affect exact paddle timing; test with your hardware.

## Response timing and profile statistics

The panel below the practice characters displays a live session average and a
rolling average (latest 20 correct timed responses, or fewer when
there is not yet enough data), separately for Receive, Send and Follow. Each character
has its own 20-response window, session average, sample count, recent accuracy
(last 20 attempts, including mistakes and skips) and comparison arrow. Slower
characters are shown first.

- Receive and Follow start timing once the audio prompt has finished; Send
  starts when the character is ready to key. Manual submission stops the clock
  at the submit press; queued paddle tones can finish afterward.
- Auto-submit excludes the configured wait after the keyer becomes idle.
  Network time, deliberate pauses and prompt/replay audio do not count.
  Replaying does not reset previously accumulated response time.
- Correct answers contribute to the speed averages. Incorrect responses retain
  their timing in the session data, but contribute only to accuracy in the
  displayed summaries. Skips and previous untimed data never contribute a
  fabricated time.
- Green ↑ shows faster responses versus up to 20 previous correct timed responses at the same WPM,
  keying method and submit mode (keying/submit settings do not affect Receive); red ↓ shows slower. No comparable prior data shows a dash;
  changes below 1% are treated as unchanged. Sample counts indicate reliability.
- Pause lesson stops the response clock and audio. Resume preserves the answers
  already keyed; interrupted prompt audio restarts from the beginning.
- Open **Stats** next to the profile selector for all modes, cumulative accuracy,
  total attempts and completed sessions. Reset each mode independently with
  confirmation. Its statistics restart; lesson progress, settings and other
  modes remain unchanged. A reset hides earlier statistics without deleting the
  historical session data.
- Existing databases upgrade automatically; old length settings of 10, 20 or
  30 become 25. Existing measured response times are reused; earlier untimed responses remain untimed.

## Keying methods

Choose the method in **Keyer settings**. The profile remembers this selection
and both physical key bindings. Existing profiles default to Iambic A.

| Method | Input | Squeeze release |
| --- | --- | --- |
| Iambic A | Dit and dah paddles; alternating while squeezed | Finish current element and stop |
| Iambic B | Dit and dah paddles; alternating while squeezed | Finish current element, add one opposite element, then stop |
| Straight key | Configured dit/straight-key binding only | Not applicable |

The software keyer supports element memory for rapid separate taps and a brief
opposite-paddle closure. The browser's key event resolution and USB HID polling
affect exact squeeze boundaries; these are software implementations, not certified
hardware keyers. A forced release on pause, focus loss, clearing, or explicit
submission stops repetition without simulating a new physical squeeze release.

In straight-key mode, key-down starts a continuous sidetone and key-up ends it.
The app measures the actual mark duration with a monotonic clock. The selected WPM
sets a nominal dit unit of 1200/WPM milliseconds; a mark under two units is a dit
and a mark of two units or longer is a dah. At 20 WPM the threshold is 120 ms.
Set WPM to match your own sending speed; the decoder does not yet estimate speed
automatically. The dah binding is ignored but remains saved for paddle use.
The incomplete mark is discarded if you pause or lose focus while holding it.
A character can be submitted only after the straight key is released. Send,
Follow and Morse Invaders all support the three methods. Previous historical
sessions without a stored keying method are treated as Iambic A for comparisons.

### Troubleshooting overlapping paddle input

Select **Test paddles** in Keyer settings. Hold dit, press dah without
releasing dit, then release each separately. Both indicators should show
Pressed during the squeeze. The last 16 browser events show physical code,
location, native repeat flag and mapped input. A newly pressed physical
key is accepted even when the browser marks its event as a repeat; duplicate
down events for an already held physical key are ignored. Modifier location
distinguishes left and right Ctrl when the reported code is ambiguous.

The diagnostic is local to your browser and does not store events or count as
practice. If the browser never reports the second closure, try ordinary
non-modifier bindings (for example brackets), and check the keyboard/HID
firmware, operating system and browser. CW Trainer cannot recover key events
that never reach the page.

## Free send

Open **Free send** from the dashboard. There is no prompt, character pool
restriction or score. Send a complete Morse character; by default it decodes
automatically after a pause, with an independently adjustable pause duration.
Disable auto-decode to submit manually with Space or Enter. Backspace clears the
current input. The latest decoded character and Morse pattern are displayed,
and characters accumulate in a transcript. A pattern outside the supported
alphabet, digits and punctuation displays **Invalid** and is appended as
`[invalid]`. Word space and Clear text are available. The transcript is temporary;
free-send practice does not alter lesson statistics or progression.

## Adaptive practice

Enable **Adaptive practice** in Training setup with any selected mode and character
pool. At session start, roughly half the questions are drawn from shuffled decks,
and half from a weighted distribution. Higher weights go to characters frequently
missed in the last 20 attempts, characters with few attempts, and characters
slower than the median comparable response at the same WPM and submit mode.
Speed requires at least three comparable timed samples per character. For Send and
Follow, the nominal CW element duration is subtracted before comparing speed, so
longer patterns are not automatically treated as weak. This is an approximation,
not a measurement of hand-key accuracy. Weights stay fixed for the session and
are recalculated next time. Highlighted characters have elevated practice weights.
This review improves your mode statistics, but does not unlock lessons or increase
WPM; disable adaptive practice to return to normal graded lessons.

## Morse Invaders

Select a character pool and category filters in Training setup, then open
**Morse Invaders**. Start with five uniquely labeled columns. Key a column
to move; if it has an invader, key its lowest invader to fire. Empty columns
skip firing. Any invalid column or incorrect shot sends the ship to the dock.
After every two kills in a physical lane, its label changes to an unused
column-pool character (or swaps with another lane if all are in use).
Existing invaders stay in their physical lanes. Small practice pools are
supplemented with easy, explicitly listed column codes; invader targets
still use only the selected practice pool.

Eliminate the chosen target (default 50) before an invader reaches the defense
line. Continuing after a win adds one column (5, 6, 7, 8), then returns to
five columns and increases descent and spawn speed by 20% per tier (up to 4×).
A new game after a loss starts over at round one.

## River Hop

Moving logs have labeled landing spots. Green highlights indicate reachable
forward jumps, and blue highlights indicate reachable backward jumps. The
three repeating sets of row labels ensure forward and backward commands
never overlap. Key a highlighted character to jump to the closest matching
spot. Five safe landing spots span each bank. Incorrect or too-distant
commands reset the frog; the current can also carry it off the edge.
Optional lateral commands start with E/T and become more complex with level.
Reserved lateral commands cannot also be landing codes. Small pools may
receive easy supplementary landing codes, listed above the game.
Choose 1, 3 or 5 crossings; continuing after each crossing advances the level,
and continuing beyond the selected goal extends it by another batch. Currents
get faster (up to 2.8×) and reach shrinks with level; slower WPM slows currents.

## CW Labyrinth

Find the exit of an original procedurally generated maze (initial size 7, 9
or 11 cells per side). Key the character next to a direction in the legend.
Unknown codes and blocked directions cause a penalty: retrace up to five
successful moves (or return to the starting tile if fewer than five).
The four direction bindings change after every five successful moves;
penalty steps don't count towards that total. Small character pools are
supplemented to four distinct direction codes. Consecutive wins add two
cells per side, up to 21×21. Starting again after a loss resets the size.

Difficulty controls the snake, which appears at the entrance after three
successful moves and follows legal passages toward the player. A collision
ends the game, including when a penalty or backward move lands on the snake.

| Difficulty | Snake movement at 20 WPM |
|---|---|
| Training | No snake |
| Novice | One cell every 4.5 seconds |
| Intermediate | One cell every 2.8 seconds |
| Expert | One cell every 1.6 seconds |

At lower WPM these intervals scale up. Pausing or losing focus freezes the
snake. The maze engine separates commands from topology for future adventure
and RPG extensions.

## Hands-free victories

All three games show a victory popup with confetti. Key a single dit to
continue, or a single dah to cancel and return to training. No Space or
Enter submission is required. In straight-key mode, short and long presses
of the configured straight key select the two options. Existing paddle
holds must be released before making a new choice; the selection does not
carry into the next round. Mouse buttons also work. Reduced-motion settings
disable the confetti animation.

All games use the saved keying mode, bindings, WPM, sidetone, manual/auto
submission, and pause on loss of focus. Game results are temporary and do
not alter lesson progress or statistics.

## Morse reference

Open **Morse reference** beside Free send. The chart contains all 44 trainer
characters, additional common punctuation and common joined prosigns. Reference
extras do not change the Koch lesson order or the graded practice pool.

## Practice bot (local LLM)

Open **Practice bot** and save a model connection. Each profile can store up to
10 named connections, each with a separate model, base URL and optional API key.
The trainer sends requests from the Docker server using native Ollama `/api/chat` or the OpenAI-compatible
`/v1/chat/completions` API. No model is bundled; run one on your own machine.

For example, with Ollama running on a LAN computer at `192.168.1.20`:

| Field | Example |
|---|---|
| Name | Ollama local |
| API type | Auto (port 11434) or Ollama native |
| Model base URL | `http://192.168.1.20:11434/v1` |
| Model | Exact installed tag from `ollama list` |
| API key | Empty for local Ollama |
| Generation token budget | 1024 |

To install a lightweight example model on the LLM host, if it is available
in your Ollama installation:

```bash
ollama pull qwen2.5:3b
ollama list
# Start Ollama listening on the LAN (if not already configured/running):
OLLAMA_HOST=0.0.0.0:11434 ollama serve
```

If Ollama already runs as a systemd service, set its OLLAMA_HOST environment
in a service override rather than starting a second instance. Restrict its
port to your trusted LAN/firewall. Verify from the Docker host (substitute the
actual address and tag):

```bash
curl http://192.168.1.20:11434/v1/chat/completions \
  -H 'Content-Type: application/json' \
  -d '{"model":"qwen2.5:3b","messages":[{"role":"user","content":"Say TEST OK"}],"stream":false}'
```

Use LAN IP rather than localhost when the LLM runs outside the trainer container.
Other OpenAI-compatible local model servers can use the same connection fields.
The Test connection button sends a short real completion. Save changes first.

For thinking-capable models (including Qwen3.5:4b), choose **Ollama native**.
Auto uses native Ollama when the URL uses port 11434 or an /api/chat path;
on other ports, explicitly select Ollama native if appropriate. Old URL
values ending in /v1 or /v1/chat/completions are converted to /api/chat in
native mode. Select OpenAI-compatible to override Auto if a proxy exposes
only /v1/chat/completions. Native Ollama requests `think: false` and uses
`options.num_predict`. The default 1024-token budget allows short final
replies even when a model needs some reasoning. If a model returns only
thinking or reaches the token limit without final text, a single retry
doubles the budget (maximum 4096). Thinking itself is never substituted for
the final reply. Ragchew text remains capped at 140 characters; active QSO replies are capped at eight words and 48 characters.
Existing saved presets get the new defaults automatically.

To diagnose a Qwen3.5:4b connection directly on the model host:

```bash
curl -s http://localhost:11434/api/chat \
  -H 'Content-Type: application/json' \
  -d '{"model":"qwen3.5:4b","messages":[{"role":"user","content":"Say TEST OK only."}],"think":false,"stream":false,"options":{"num_predict":1024}}' \
  | jq '{content: .message.content, done_reason, eval_count}'
```


**Trusted LAN only:** profiles are not authenticated. Keys are write-only through
the API/list UI but stored unencrypted in the persistent SQLite database. Any
LAN user who can select a profile can use its saved model connection. Keys are
not included in logs or profile data. Changing a URL clears the old key unless
you supply a new one. Do not expose this application to the internet without
proper authentication, authorization, TLS and endpoint restrictions. The bot
allows loopback and private LAN IP addresses by default, refuses redirects and
environment proxies, and does not permit link-local metadata addresses. To
allow a trusted Docker service name or other model host explicitly, set
`CW_BOT_ALLOWED_HOSTS=ollama,host.docker.internal` in the trainer container.
Set `CW_BOT_ENABLED=0` to disable model requests.

### Session modes

- **Simulated QSO:** the trainer calls CQ as one simulated station. Listen to
  its short transmission, then key your own reply and submit with Enter (or
  auto-send). Only your actual replies advance the model conversation. The
  station retains its callsign, name and QTH, and replies are limited to eight
  words / 48 characters. The trainer controls the CQ and closing transmissions;
  send 73 or SK to end the QSO, then select Next QSO to contact a different
  simulated station without ending your practice log. There are no automatic
  transmissions while waiting for you. Optional copy practice scores your
  copy before asking you to key your own reply; copy text is never sent to the
  model as a conversation turn.
- **Ragchew:** the model opens with a short greeting, then listens to your
  decoded CW messages and answers in short plain-language or amateur-radio
  phrases. No real radio transmission occurs. The model cannot know your
  intended text, so ragchew is not automatically graded.

Start and stop whenever you want. The selected WPM, sidetone and paddle mode
apply to both transmit and receive. Playback uses standard 1-, 3- and 7-dit
silence intervals. For sending, character and word gaps default to 3 and 7
dit units (independently adjustable). Space inserts a word boundary; Enter
sends your entire turn. Auto-send can submit after an adjustable longer silence.
Backspace clears the draft. The bot accepts both iambic modes and straight key.
The display checkbox hides decoded text for ear-only practice without
removing it from the log.

After stopping, download a human-readable text log and/or a structured JSON
timing log. The JSON contains each transmitted or decoded message, pattern
boundaries, invalid decodes, element durations and gaps relative to session
start, copy results, and unsent draft. Paddle timings are generated keyer
durations and straight-key timings are browser-measured press durations,
not physical RF measurements. Logs stay in browser memory until downloaded;
the latest completed log per profile remains available in that tab until a
new session replaces it or the page reloads. The model sees only a bounded
recent context; the log retains the whole session. Stop cancels local playback
and ignores pending model results, although the model server may finish an
already-started request. Bot sessions do not affect lesson statistics.

## Tests

```bash
pip install httpx
python -m unittest discover -s tests -v
node --test tests/*.test.js
node --check static/trainer.js
```

GitHub Actions runs the Chromium regression test before publishing. For local
browser integration testing, run an isolated instance on port 8765
and install Playwright plus a supported Chromium browser, then:

```bash
CW_DB=/tmp/cw-smoke.sqlite3 uvicorn app:app --port 8765
# In another terminal:
python -m pip install playwright
CHROMIUM=/path/to/chromium python tests/smoke_browser.py
```

## Public hosting considerations

This release is intended for a trusted local network only. A profile is a
name, not authentication, and anyone who can reach the app can access or change
profiles. Do not expose this release directly to the Internet. Before adding it
to a public website, add authenticated profiles, authorization, CSRF protection
as appropriate, abuse/rate limits and an HTTPS reverse proxy. Back up the data
directory while the application is stopped (or use the SQLite online backup API).
A distribution license has not yet been selected.
