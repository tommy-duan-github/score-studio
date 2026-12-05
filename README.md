# Score Studio

Turn piano or multi-instrument **audio** and **MIDI** into readable, editable sheet music—in your browser or as a portable Windows desktop app.

![Score Studio](docs/screenshots/studio-light.png)

<details><summary>Dark theme</summary>

![Score Studio, dark theme](docs/screenshots/studio-dark.png)

</details>

```
audio ─► Transkun v2 (piano) / YourMT3+ (multi-instrument) ─┐
MIDI  ──────────────────────────────────────────────────────┴─► DuET (rhythm, bars, hands, key) ─► engraver (1–4 voices/staff) ─► MusicXML ─► editor
```

- **Transcribe** `.mp3`, `.wav`, `.flac`, `.m4a`, `.ogg`, or MIDI on CPU or an NVIDIA GPU. Choose **Piano** or **Multiple instruments** (beta, one part per instrument via YourMT3+).
- **Edit** directly on the score: change hand, voice (1–4), duration, spelling, pitch, or part instrument, delete notes, undo/redo, and work through the **Review** list of uncertain spots.
- **Play & read** the original recording or the score synth (using bundled Salamander Grand Piano samples) with a following playhead—click any note to jump there. Full-screen **Read** mode supports vertical scroll, sideways scroll, and tap-to-turn pages.
- **Export** scores (MusicXML, MIDI, Print / PDF) or audio (rendered `.wav`, original audio).
- **Assistant** (optional): connect DeepSeek to propose structured, previewable edits for selected measures.
- **MCP** endpoint so AI agents can transcribe, read, edit, and export scores.

## Quick start (Docker)

```bash
git clone https://github.com/tommy-duan-github/score-studio.git
cd score-studio
docker compose up -d --build
```

Open <http://localhost:19287>. The first build downloads PyTorch (CPU), DuET and its weights, and Transkun, so it takes a few minutes. Once built, transcription runs offline. See [docs/DOCKER.md](docs/DOCKER.md) for password protection, CPU limits, MCP setup, and environment variables.

## Windows desktop app (portable)

The portable Windows release (`release/score-studio-<version>-windows/`) requires no installation:

1. Double-click **ScoreStudio.exe** to open the app in a native window (Edge WebView2).
2. On first launch, download the models from Hugging Face with one click (DuET for piano, plus YourMT3+ for multi-instrument mode) into the local `models` folder; after that, the app runs offline.
3. All projects and settings stay inside the folder's own `data` directory, and NVIDIA GPUs are used automatically when available (optional CUDA acceleration can also be downloaded in **Settings › Storage**).

Use **Settings › Storage** (available in both desktop and Docker) to inspect disk usage, manage model downloads, and bulk-delete projects.

## Run locally

**Requirements:** Python 3.11+ (3.12 recommended), Node.js 20.19+, Git, and [FFmpeg](https://ffmpeg.org/) on `PATH` for audio input. An NVIDIA GPU with CUDA is optional but speeds up audio transcription.

```bash
git clone https://github.com/tommy-duan-github/score-studio.git
cd score-studio
python -m venv .venv
# Windows: .venv\Scripts\activate     Linux/macOS: source .venv/bin/activate

# 1. PyTorch: pick ONE
pip install torch torchaudio --index-url https://download.pytorch.org/whl/cpu      # CPU
pip install torch torchaudio --index-url https://download.pytorch.org/whl/cu128    # NVIDIA GPU

# 2. Models and backend
pip install "duet-score @ https://github.com/wei-zeng98/DuET/archive/6ac226b28206512eadd15be49579f04e00550759.tar.gz"
pip install --no-deps transkun==2.0.1
pip install -r backend/requirements.txt

# 3. Web UI
npm --prefix web ci
npm --prefix web run build

# 4. Start
python -m uvicorn app.main:app --app-dir backend --host 127.0.0.1 --port 8000
```

Open <http://127.0.0.1:8000>. On Windows, after initial setup, `start.bat` and `stop.bat` handle building (if needed) and starting/stopping the server.

- **Model caching:** Model weights are not stored in this repository. The Transkun v2 checkpoint comes with its pip package, while DuET weights (`Wayne42/DuET` on Hugging Face) download automatically on first transcription and cache in `~/.cache/huggingface`.
- **Multi-instrument (experimental):** An optional YourMT3+ setup enables *Multiple instruments* mode with one part per detected instrument (e.g., Violin + Piano). See [docs/MULTI_INSTRUMENT.md](docs/MULTI_INSTRUMENT.md).

## Usage

1. **Transcribe:** Drop an audio or MIDI file onto **New transcription** and choose *Piano* or *Multiple instruments*. MIDI typically takes 1–3 minutes; audio takes several minutes per minute of music on CPU and is much faster on GPU.
2. **Edit:** Click a note to edit it in the **Note** panel (or click to move the playhead there). Shift-click or drag to select multiple notes, and click a bar number to select a measure.
   - Shortcuts: `R`/`L` sets the hand, `1`–`4` sets the voice, `↑`/`↓` transposes (`Shift` + arrows for octaves), `Del` deletes, and `Space` plays/pauses.
3. **Review & engrave:** Work through the **Review** tab for the engraver's uncertain spots (key, voices, meter), and adjust voices per staff (1–4), hand span, and automatic keys/spelling in the **Engraving** tab.
4. **Read:** Click **Read** in the score toolbar for full-screen reading mode. Its liquid-glass bar provides playback, original audio vs. synth, speed, transpose, and page turning (*Vertical scroll*, *Sideways scroll*, or *Tap to turn pages*—tap left/right, swipe, or use arrow/Page keys). Your choice is remembered.
5. **Export:** Download **Score** formats (MusicXML, MIDI, Print / PDF) or **Audio** (rendered `.wav`, original audio).

- **Settings:** Open **Settings** at the bottom left of the sidebar for **General** (theme, English / 简体中文), **Performance** (CPU/GPU limits), **Storage** (disk usage, model downloads, bulk project delete), and **About**.
- **Assistant:** Open **Assistant → setup** and paste a [DeepSeek](https://platform.deepseek.com/) API key, or set `DEEPSEEK_API_KEY`. The key is stored only in your local `data/config.json` (git-ignored).
- **Data & docs:** Projects live in `data/projects/<id>/` (delete a folder to remove a project). See [docs/API.md](docs/API.md) for the HTTP API and [RESEARCH.md](RESEARCH.md) for background notes.

## Development and releases

### Local development

Run the backend with `--reload`, then start the Vite dev server (`http://localhost:5173`, proxying `/api` to port `8000`):

```bash
npm --prefix web run dev
```

- `npm --prefix web run dev:mock` runs the UI against a built-in demo score with no backend required.
- `npm --prefix web run test:smoke` runs the Playwright smoke tests (requires Chrome installed).
- `.venv/Scripts/python desktop/main.py` launches the native desktop window directly in development (`pip install pywebview` first).

### Building the Windows desktop app

From a working local setup (plus the optional multi-instrument environment if desired):

```bash
npm --prefix web run build
.venv/Scripts/python desktop/build.py            # flags: --with-models (offline), --no-mt3, --zip
```

`desktop/build.py` bundles the standalone Python behind `.venv`, its packages (with `pywebview`), DuET weights, YourMT3+, and `ffmpeg`, and compiles the `ScoreStudio.exe` launcher (`desktop/launcher.cs`) using Windows' built-in C# compiler.

### Release bundles

`python tools/release.py` builds both distribution folders for the version defined in `backend/app/__init__.py`:

- `release/score-studio-<version>/` — Docker image tarball (with YourMT3+), `docker-compose.yml`, NAS `README.md`, `CHANGES.md`, `HERMES.md`, and `SHA256SUMS`.
- `release/score-studio-<version>-windows/` — Portable Windows desktop folder.

Pass `--docker` or `--windows` to build only one, or `--docker --docs-only` to regenerate the Docker release docs without rebuilding the image. All release inputs come from tracked files (`packaging/docker/`, `docker-compose.yml`, and the matching section of [CHANGELOG.md](CHANGELOG.md)); `release/` itself is build output and can be deleted safely.

## Dependencies and licenses

Score Studio's own code is released under the [MIT License](LICENSE). Third-party dependencies are downloaded at install or build time and retain their own licenses:

| Component | Used for | License |
|---|---|---|
| [DuET](https://github.com/wei-zeng98/DuET) code / engraver fork in `backend/app/engrave/` | MIDI → score | MIT |
| [DuET weights](https://huggingface.co/Wayne42/DuET) | MIDI → score model | **CC BY-NC 4.0 (non-commercial only)** |
| [Transkun v2](https://github.com/Yujia-Yan/Transkun) | audio → MIDI | MIT |
| [YourMT3+](https://github.com/mimbres/YourMT3) code + weights (optional, multi-instrument) | audio → multi-instrument notes | Apache-2.0 |
| [PyTorch](https://pytorch.org/) | model runtime | BSD-3-Clause |
| [FastAPI](https://fastapi.tiangolo.com/) / [Uvicorn](https://www.uvicorn.org/) | web server | MIT / BSD-3-Clause |
| [Verovio](https://www.verovio.org/) (Python + WASM) | engraving / rendering | LGPL-3.0-or-later |
| [React](https://react.dev/), [Tone.js](https://tonejs.github.io/), [@tonejs/midi](https://github.com/Tonejs/Midi) | UI, playback | MIT |
| [Lucide](https://lucide.dev/) | icons | ISC |
| [Rubik](https://github.com/googlefonts/rubik) font | UI font | SIL OFL 1.1 |
| [Salamander Grand Piano](https://tonejs.github.io/audio/salamander/) samples (bundled) | score playback | CC BY 3.0 |
| [FFmpeg](https://ffmpeg.org/) | audio decoding | LGPL/GPL (depending on build) |

Because the DuET weights are **non-commercial**, transcription with this tool is for personal and research use only. See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) for details.
