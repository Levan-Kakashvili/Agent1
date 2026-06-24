# Agent1 — Autonomous Supervisor Launcher

Agent1 runs **Claude Code as an autonomous Supervisor** that plans and builds an entire
project from a description you give it — delegating to specialized worker agents (assets,
docs, code, and any others it decides it needs), installing whatever software the project
requires, and saving all state to disk so it can **resume after a power cycle with no work
lost**.

## What's in here

| File | Purpose |
|------|---------|
| `run.bat` | **Control Room launcher** for **Windows** (opens the dashboard) |
| `run.command` | **Control Room launcher** for **macOS** (double-click) |
| `setup.bat` / `setup.sh` | First-run requirement check + auto-install (Node.js, git, Claude CLI) |
| `electron-main.js` | Desktop-app wrapper (runs the dashboard in a real app window) |
| `package.json` | Desktop-app build config (electron + electron-builder) |
| `.github/workflows/build-installers.yml` | CI that builds the Windows `.exe` and macOS `.dmg` |
| `server.js` | Local bridge: serves the dashboard, runs the Supervisor loop, streams live progress |
| `run.html` | The **Control Room dashboard** (penguin agents, phases, live progress) |
| `run.sh` | Headless terminal launcher for **macOS / Linux** (no dashboard) |
| `supervisor_prompt.md` | The operating manual fed to Claude (how it works) |
| `alert.sh` / `alert.bat` | Loud colored "HUMAN NEEDED" banner (used by the headless flow) |
| `README.md` | This file |

## How to use (the Control Room dashboard)

1. **Start the dashboard:**
   - **Windows:** double-click `run.bat`
   - **macOS:** double-click `run.command`

   A local server starts and your browser opens the **Agent1 Control Room** automatically.
2. **Describe your project** in the dashboard. You can either:
   - **Type it directly** in the box (great for small/medium ideas), or
   - Paste the **path to a file** or **folder** that contains the description.
   Optionally give it a name (otherwise it's auto-named).
3. Click **Launch & watch**. After that it works **fully autonomously** and asks nothing
   more — you just watch the penguins work.

**Each project is built in its own subfolder** under `Agent1/projects/<name>/` — *never*
in the Agent1 folder itself. For example, a "CarGuru-style portal" becomes
`projects/carguru/`. Typed descriptions are saved as `IDEA.md` inside that folder; a file
or folder you point at is **copied** in (your original is left untouched).

## What the Control Room shows you

- **Overall progress bar** and the current **phase** (Initializing → Planning → Assets →
  Building → Testing → Finalizing → Complete), plus iteration count and elapsed time.
- **🐧 Penguin agents** — every worker the Supervisor summons appears as an animated
  penguin card explaining *who it is*, *its role*, and *what it's doing right now*
  (waddling while working, ✅ when done).
- **📡 Live activity feed** — a running narration of what's happening (commands run, files
  written, agents summoned/finished) straight from the Supervisor's event stream.
- **Task ledger** — the live `tasks.json` with each task's status.
- A flashing **HUMAN NEEDED** banner when something needs you (see below).
- A list to **resume** any existing project with one click.

> Prefer the old terminal-only flow? `run.sh` still runs the Supervisor headlessly on
> macOS/Linux and builds in the description's own folder.

## Install as a desktop app (Windows / macOS)

You can ship Agent1 as a normal installable application (a real window, an icon, a
Start-menu/Applications entry) instead of running `run.bat`. It's an Electron app.

**Get the installers automatically (recommended — also builds the Mac `.dmg`):**
1. Push this repo to GitHub (already done if you're reading this there).
2. Go to the **Actions** tab → **Build installers** → **Run workflow**. (Or push a tag like
   `v1.0.0` to also publish them to a **Release**.)
3. Download the `windows-installer` (`.exe`) and `macos-installer` (`.dmg`) artifacts.

**Build locally instead:**
```bash
npm install
npm run dist           # builds for your current OS into ./dist
# npm run dist:win   /  npm run dist:mac   /  npm run dist:linux
```
The installer lands in `./dist/` (e.g. `Agent1 Control Room Setup x.y.z.exe`).

**Notes**
- The app still needs the **Claude Code CLI** (signed in) and **git** on the machine — the
  installer can't bundle Claude Code. The app checks for them on launch and points the user
  to the downloads if missing.
- Built projects are saved to **Documents → `Agent1 Projects`** (the app bundle is read-only).
- Builds are **unsigned**, so first launch shows a SmartScreen (Windows) / Gatekeeper (macOS)
  warning — choose "Run anyway" / right-click → Open. Add code-signing certs later to remove it.

## What it does automatically

- **Checks** that the `claude` CLI is installed (and tells you how to install it if not).
- **Sets up persistence** in the workspace: `git` repo, a task ledger
  (`.claude/state/tasks.json`), a `memory/` knowledge base, and a self-describing
  `CLAUDE.md`.
- **Decomposes** the goal into tasks and **delegates** them to worker agents, running
  independent ones in parallel.
- **Installs any software/dependencies** the project needs (e.g. `ffmpeg` for a video
  tool) using your OS package manager, and verifies them.
- **Chooses a production-grade stack** and architecture, documenting its decisions.
- **Commits after every completed unit of work** — git history is the crash-proof record.
- **Writes `HUMAN_TODO.md`** with simple, click-by-click instructions whenever something
  needs a human (e.g. creating a Supabase project, getting an API key) — then keeps
  working on everything else.
- **Stops** when done, writing `.claude/state/PROJECT_COMPLETE`.

## Resuming (power cycle, crash, or just re-running)

State lives entirely on disk, so resuming is automatic: just run the launcher again with
the same description path. Each run performs a "resume ritual" — it reads the ledger,
memory, and `git log`, reconciles them against the actual files, and continues from the
first unfinished task. The launcher loops and relaunches Claude until the
`PROJECT_COMPLETE` marker appears (or `MAX_ITERS` is reached).

If you see `HUMAN_TODO.md`, do the items in it (they're written for non-technical users),
mark them `[x]`, and re-run — the agent picks up where it left off.

## When the agent needs you (the "god mode" alert)

Whenever something can only be done by a human (e.g. creating a Supabase project, getting
an API key), you'll see an unmissable colored banner with a beep:

```
::::::::::::::::::::::::::::::::::::::::::::::::::::::::::::::::::::::::::::
::    👼  H U M A N   N E E D E D   —   G O D   M O D E   👼          ::
::::::::::::::::::::::::::::::::::::::::::::::::::::::::::::::::::::::::::::
```

**Chain of command:** only the head agent (Agent1) ever asks you for anything. Worker
agents report their needs up to Agent1, which collects them, shows you the banner, and then
hands the answers back down to the workers. You only ever deal with Agent1. The launcher
also re-fires this banner automatically after any run that left unchecked `[ ]` items in
`HUMAN_TODO.md`, so it stays in your face until you act.

## Options (environment variables)

| Variable | Default | Meaning |
|----------|---------|---------|
| `CLAUDE_MODEL` | `opus` | Model passed to Claude Code |
| `MAX_ITERS` | `100` | Max relaunch iterations before stopping |
| `PORT` | `4505` | Port for the Control Room dashboard (auto-increments if busy) |

Examples:
- Windows: `set MAX_ITERS=200 && run.bat`
- macOS/Linux (headless): `MAX_ITERS=200 CLAUDE_MODEL=opus ./run.sh ~/ideas/app.md`

## ⚠️ Safety

The launchers run Claude with `--dangerously-skip-permissions` so it can install software
and edit/run files **without stopping to ask**. This is required for true autonomy, but it
means the agent can run arbitrary commands on your machine. **Run Agent1 only in an
environment you trust** (ideally a dedicated machine, VM, or container), and review the
git history and `HUMAN_TODO.md` to see exactly what it did.

Logs for each iteration are saved under `<workspace>/.claude/logs/` (macOS/Linux).

## Requirements

**These are checked and auto-installed on the first run** by `setup.bat` (Windows, via
`winget` + `npm`) / `setup.sh` (macOS/Linux, via Homebrew/apt/dnf/pacman + `npm`), which
`run.bat`/`run.command` call before starting. If something is installed, you'll be asked to
re-launch once so the new tool is on PATH. Manual install is only needed if auto-install
can't run (e.g. no `winget` on older Windows):

- [Node.js](https://nodejs.org) — runs the Control Room dashboard server.
- `git` — the agent uses it for checkpointing. ([git for Windows](https://git-scm.com/download/win))
- [Claude Code CLI](https://claude.com/claude-code) — installed via `npm install -g @anthropic-ai/claude-code`.
  You must be **signed in** to it (run `claude` once and authenticate).
- Internet access (for model calls and installing dependencies).
