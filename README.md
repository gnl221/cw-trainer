# CW Trainer

A self-hosted, keyboard- and USB-paddle-compatible Morse code trainer for amateur radio.
Built with Python, FastAPI, SQLite and browser-native JavaScript/Web Audio. No cloud
service, sound-card server, external JavaScript service or account provider is required.

**v0.5.0 alpha** — improved Morse Invaders, River Hop and CW Labyrinth.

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
provide the character introduction sequence:

```
M K R S U A P T L O W I . N J E F 0 Y , V G 5 / Q 9 Z H 3 8 B ? 4 2 7 C 1 D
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
Cumulative review, free practice and adaptive practice never advance the course. Free practice also
includes X and 6, which are not listed in the 37 published lessons, plus common
additional punctuation (= + - @). Auto-speed can apply to any passed non-adaptive session.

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
**Morse Invaders**. Up to five lanes have unique column labels. Key a column
to move; if it has an invader, key its lowest invader to fire. An empty column
still moves your ship but skips the fire phase. Any invalid column or incorrect
shot sends the ship to the dock on the right, restores move mode, and counts a miss.
After every two kills in a physical lane, its label changes to an unused pool
character (or swaps with another lane if every pool character is in use).
A one-character pool cannot rotate. Existing invaders stay in their physical lanes.

Eliminate the chosen target (default 50) before an invader reaches the defense
line. The game supports configurable difficulty, pause, and all keying methods.

## River Hop

An original river crossing challenge. Moving logs have labeled landing spots;
only the next row's spots within jumping distance are highlighted. Key a
highlighted character to jump to the nearest reachable matching spot.
Incorrect or out-of-range characters send the frog back to the start.
The current carries the frog along with its log; falling off the edge resets
the crossing. Key the finish-bank character after the last row. Select 1, 3 or 5
crossings; later levels have faster currents and shorter jumping reach.
Optional lateral commands start with E/T and become longer on later levels.
They are reserved independently from normal landing labels. A lateral hop
without a reachable spot also returns the frog to the starting bank.
Current speeds scale down at lower configured WPM.

## CW Labyrinth

Find the exit of an original procedurally generated maze (7, 9 or 11 cells
per side). Key the character next to a direction in the legend. Wrong codes or
blocked directions count misses without moving. All four direction bindings
change after every five successful moves. If your practice pool has fewer
than four characters, easy extra command characters are listed and added.
The maze engine keeps movement commands separate from topology for future
adventure/RPG extensions.

All three games use the saved keying mode, paddle bindings, WPM, sidetone,
manual/auto submission, and pause on loss of focus. Game results are temporary
and do not alter lesson progress or statistics.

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
