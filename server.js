#!/usr/bin/env node
/*
 * Agent1 — Control Room bridge server (zero dependencies, Node >= 16).
 *
 * Serves run.html (the dashboard), launches the autonomous Supervisor
 * (Claude Code) in a resume loop, and streams structured progress events
 * (phases, "summoned" penguin agents, live activity) to the browser via SSE.
 *
 * Every project is built in its OWN subfolder under ./projects/<slug>/ —
 * never in the Agent1 folder itself.
 *
 * Env overrides:  CLAUDE_MODEL=opus   MAX_ITERS=100   PORT=4505
 */
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const SCRIPT_DIR = __dirname;
const PROMPT_FILE = path.join(SCRIPT_DIR, 'supervisor_prompt.md');
const HTML_FILE = path.join(SCRIPT_DIR, 'run.html');
// Where built projects live and where we write logs. Overridable so the
// packaged desktop app can point these at a writable user folder (it can't
// write inside Program Files / the app bundle). Defaults keep the plain
// `node server.js` behaviour unchanged.
const PROJECTS_DIR = process.env.AGENT1_PROJECTS_DIR || path.join(SCRIPT_DIR, 'projects');
const DATA_DIR = process.env.AGENT1_DATA_DIR || SCRIPT_DIR;
try { fs.mkdirSync(DATA_DIR, { recursive: true }); } catch (_) {}

const MODEL = process.env.CLAUDE_MODEL || 'opus';
const MAX_ITERS = parseInt(process.env.MAX_ITERS || '100', 10) || 100;
let PORT = parseInt(process.env.PORT || '4505', 10) || 4505;

// --- persistent log so failures are never invisible ---
const LOG_FILE = path.join(DATA_DIR, 'server.log');
function slog(s) {
  const line = '[' + new Date().toISOString() + '] ' + s;
  try { console.log(line); } catch (_) {}
  try { fs.appendFileSync(LOG_FILE, line + '\n'); } catch (_) {}
}
// Never let a stray error kill the dashboard silently.
process.on('uncaughtException', (e) => slog('UNCAUGHT: ' + (e && e.stack ? e.stack : e)));
process.on('unhandledRejection', (e) => slog('UNHANDLED REJECTION: ' + (e && e.stack ? e.stack : e)));
try { fs.writeFileSync(LOG_FILE, ''); } catch (_) {}
slog('server.js starting — node ' + process.version + ' on ' + process.platform);

const PENGUIN_NAMES = [
  'Pingu', 'Tux', 'Waddles', 'Skipper', 'Mumble', 'Pesto', 'Gunter', 'Rico',
  'Kowalski', 'Private', 'Nibbles', 'Captain', 'Flippers', 'Iceberg', 'Frosty',
  'Snowy', 'Pip', 'Tuxedo', 'Noot', 'Slushy', 'Berg', 'Chilly', 'Pebbles', 'Floe',
];

// -------------------------------------------------------------------------
// Live state (single active project at a time — matches the single-Supervisor design)
// -------------------------------------------------------------------------
let seq = 0;
const freshState = () => ({
  active: false,
  status: 'idle', // idle | running | complete | stopped | maxed | error
  statusText: '',
  project: null,  // {name, slug, workspace, descriptionPath, mode, goal}
  iteration: 0,
  maxIters: MAX_ITERS,
  model: MODEL,
  phase: 'Idle',
  now: '',        // latest narration ("what's happening now")
  startedAt: 0,
  agents: [],     // [{id, name, emoji, role, task, status, startedAt, summary}]
  tasks: [],      // [{id, title, role, status, depends_on}]
  progress: 0,    // 0..100
  human: { active: false, count: 0, file: '' },
  feed: [],       // [{id, ts, kind, icon, text}]
});
let state = freshState();

let currentChild = null;
let stopRequested = false;
let runOpts = null; // {workspace, descriptionPath, resume, marker}

// -------------------------------------------------------------------------
// SSE clients + broadcasting
// -------------------------------------------------------------------------
const clients = new Set();
let broadcastTimer = null;
function broadcast() {
  if (broadcastTimer) return;
  broadcastTimer = setTimeout(() => {
    broadcastTimer = null;
    const payload = 'data: ' + JSON.stringify(state) + '\n\n';
    for (const res of clients) {
      try { res.write(payload); } catch (_) { /* dropped */ }
    }
  }, 120);
}

// -------------------------------------------------------------------------
// Feed helpers
// -------------------------------------------------------------------------
function truncate(s, n) {
  s = String(s == null ? '' : s);
  return s.length > n ? s.slice(0, n) + '…' : s;
}
function pushFeed(kind, icon, text) {
  state.feed.push({ id: ++seq, ts: Date.now(), kind, icon, text: truncate(text, 2000) });
  if (state.feed.length > 300) state.feed = state.feed.slice(-300);
}
function rel(p) {
  if (!p) return '';
  try {
    if (runOpts && runOpts.workspace) {
      const r = path.relative(runOpts.workspace, p);
      if (r && !r.startsWith('..')) return r.replace(/\\/g, '/');
    }
  } catch (_) {}
  return path.basename(p);
}

// -------------------------------------------------------------------------
// Agent (penguin) tracking
// -------------------------------------------------------------------------
function summonAgent(id, description, subagentType, prompt) {
  if (state.agents.some((a) => a.id === id)) return;
  const name = PENGUIN_NAMES[state.agents.length % PENGUIN_NAMES.length] +
    (state.agents.length >= PENGUIN_NAMES.length ? ' ' + (Math.floor(state.agents.length / PENGUIN_NAMES.length) + 1) : '');
  const role = subagentType || 'worker';
  const task = description || (prompt ? truncate(prompt.split('\n')[0], 80) : 'a task');
  state.agents.push({
    id, name, emoji: '🐧', role, task, status: 'working',
    startedAt: Date.now(), summary: '',
  });
  pushFeed('summon', '🐧', `Summoned ${name} (${role}) — it will: ${task}`);
}
function finishAgent(id, summary) {
  const a = state.agents.find((x) => x.id === id);
  if (!a || a.status === 'done') return;
  a.status = 'done';
  a.summary = truncate(summary || '', 400);
  pushFeed('done', '✅', `${a.name} finished its task.`);
}

// -------------------------------------------------------------------------
// Stream-json event handling
// -------------------------------------------------------------------------
function handleToolUse(b) {
  const name = b.name || '';
  const input = b.input || {};
  if (name === 'Agent' || name === 'Task') {
    summonAgent(b.id, input.description, input.subagent_type, input.prompt);
  } else if (name === 'Bash') {
    const cmd = String(input.command || '').split('\n')[0];
    if (cmd) pushFeed('cmd', '⌨️', 'Running: ' + truncate(cmd, 140));
  } else if (name === 'Write') {
    pushFeed('file', '📝', 'Writing ' + rel(input.file_path));
  } else if (name === 'Edit' || name === 'MultiEdit') {
    pushFeed('file', '✏️', 'Editing ' + rel(input.file_path));
  } else if (name === 'WebFetch' || name === 'WebSearch') {
    pushFeed('web', '🌐', truncate(input.url || input.query || 'web lookup', 120));
  }
  // Read/Grep/Glob/TodoWrite are intentionally skipped to keep the feed readable.
}

function handleEvent(ev) {
  if (!ev || !ev.type) return;
  if (ev.type === 'assistant' && ev.message && Array.isArray(ev.message.content)) {
    for (const b of ev.message.content) {
      if (b.type === 'text' && b.text && b.text.trim()) {
        const t = b.text.trim();
        pushFeed('narration', '💬', t);
        state.now = truncate(t, 600);
      } else if (b.type === 'tool_use') {
        handleToolUse(b);
      }
    }
  } else if (ev.type === 'user' && ev.message && Array.isArray(ev.message.content)) {
    for (const b of ev.message.content) {
      if (b.type === 'tool_result') {
        let txt = '';
        if (typeof b.content === 'string') txt = b.content;
        else if (Array.isArray(b.content)) txt = b.content.map((c) => c.text || '').join(' ');
        finishAgent(b.tool_use_id, txt);
      }
    }
  } else if (ev.type === 'system' && ev.subtype === 'init') {
    pushFeed('system', '⚙️', 'Supervisor session started (model ' + (ev.model || MODEL) + ').');
  } else if (ev.type === 'result') {
    if (ev.result) pushFeed('result', '🏁', truncate(ev.result, 400));
  }
  broadcast();
}

function processLine(line) {
  line = line.trim();
  if (!line || line[0] !== '{') return;
  let ev;
  try { ev = JSON.parse(line); } catch (_) { return; }
  handleEvent(ev);
}

// -------------------------------------------------------------------------
// Ledger / human-todo / completion polling
// -------------------------------------------------------------------------
let lastTasksMtime = 0;
function pollLedger() {
  if (!runOpts || !runOpts.workspace) return;
  const ws = runOpts.workspace;
  // tasks.json
  try {
    const tf = path.join(ws, '.claude', 'state', 'tasks.json');
    const st = fs.statSync(tf);
    if (st.mtimeMs !== lastTasksMtime) {
      lastTasksMtime = st.mtimeMs;
      const data = JSON.parse(fs.readFileSync(tf, 'utf8'));
      if (Array.isArray(data.tasks)) {
        state.tasks = data.tasks.map((t) => ({
          id: t.id, title: t.title, role: t.role,
          status: t.status, depends_on: t.depends_on || [],
        }));
      }
      if (data.goal && state.project) state.project.goal = data.goal;
      if (data.project && state.project && !state.project.name) state.project.name = data.project;
      recomputeProgress();
      broadcast();
    }
  } catch (_) { /* not created yet */ }

  // HUMAN_TODO.md
  try {
    const htf = path.join(ws, 'HUMAN_TODO.md');
    const txt = fs.readFileSync(htf, 'utf8');
    const count = (txt.match(/\[ \]/g) || []).length;
    const active = count > 0;
    if (active !== state.human.active || count !== state.human.count) {
      if (active && !state.human.active) {
        pushFeed('human', '🙋', `${count} item(s) need a human — open HUMAN_TODO.md.`);
      }
      state.human = { active, count, file: htf };
      broadcast();
    }
  } catch (_) {
    if (state.human.active) { state.human = { active: false, count: 0, file: '' }; broadcast(); }
  }

  // completion marker
  try {
    if (fs.existsSync(runOpts.marker) && state.status === 'running') {
      state.status = 'complete';
      state.progress = 100;
      state.phase = 'Complete';
      pushFeed('system', '🎉', 'PROJECT_COMPLETE marker found — project finished!');
      broadcast();
    }
  } catch (_) {}
}
setInterval(pollLedger, 1500);

function recomputeProgress() {
  const t = state.tasks;
  if (state.status === 'complete') { state.progress = 100; state.phase = 'Complete'; return; }
  if (t.length) {
    const done = t.filter((x) => x.status === 'done').length;
    state.progress = Math.round((done / t.length) * 100);
  }
  state.phase = derivePhase();
}
function derivePhase() {
  if (state.status === 'complete') return 'Complete';
  const t = state.tasks;
  if (!t.length) return state.iteration <= 1 ? 'Initializing' : 'Planning';
  const done = t.filter((x) => x.status === 'done').length;
  if (done === t.length) return 'Finalizing';
  const ip = t.find((x) => x.status === 'in_progress');
  if (ip) {
    const r = (ip.role || '').toLowerCase();
    if (r.includes('doc')) return 'Documentation';
    if (r.includes('asset')) return 'Assets';
    if (r.includes('test')) return 'Testing';
    if (r.includes('code') || r.includes('engineer') || r.includes('devops')) return 'Building';
    return 'Working';
  }
  return 'Building';
}

// -------------------------------------------------------------------------
// Supervisor loop
// -------------------------------------------------------------------------
function qwin(s) { return '"' + String(s).replace(/"/g, '\\"') + '"'; }

function initPrompt(descPath) {
  return `You are the autonomous Supervisor agent. Read the operating manual at '${PROMPT_FILE}' IN FULL and follow it exactly. The project description is located at: '${descPath}'. Your working directory is this project workspace. Perform first-run initialization, decompose the work into the task ledger, and begin implementing autonomously. Never ask the user any questions.`;
}
function resumePrompt(descPath) {
  return `You are the autonomous Supervisor agent. Read the operating manual at '${PROMPT_FILE}' IN FULL and follow it exactly. RESUME the in-progress project: perform the startup/resume ritual (read .claude/state/tasks.json, MEMORY.md, memory/, and 'git log'; reconcile against files on disk), then continue from the first runnable unfinished task. The project description is at: '${descPath}'. Never ask the user any questions.`;
}

function spawnClaude(prompt, cwd, logFile) {
  const out = fs.createWriteStream(logFile, { flags: 'a' });
  let child;
  if (process.platform === 'win32') {
    const cmd = 'claude -p --model ' + MODEL +
      ' --output-format stream-json --verbose --dangerously-skip-permissions' +
      ' --add-dir ' + qwin(SCRIPT_DIR);
    child = spawn(cmd, { cwd, shell: true });
  } else {
    const args = ['-p', '--model', MODEL, '--output-format', 'stream-json', '--verbose',
      '--dangerously-skip-permissions', '--add-dir', SCRIPT_DIR];
    child = spawn('claude', args, { cwd, shell: false });
  }
  try { child.stdin.write(prompt); child.stdin.end(); } catch (_) {}

  let buf = '';
  child.stdout.on('data', (d) => {
    out.write(d);
    buf += d.toString('utf8');
    let idx;
    while ((idx = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, idx);
      buf = buf.slice(idx + 1);
      processLine(line);
    }
  });
  child.stderr.on('data', (d) => out.write(d));
  child.on('error', (err) => {
    pushFeed('error', '⛔', 'Failed to launch claude: ' + err.message);
    broadcast();
  });
  return child;
}

function iterate() {
  if (stopRequested) return finish('stopped', 'Stopped by you.');
  if (fs.existsSync(runOpts.marker)) return finish('complete', 'Project complete.');
  if (state.iteration >= MAX_ITERS) return finish('maxed', `Reached ${MAX_ITERS} iterations.`);

  state.iteration += 1;
  // mark current penguins from prior iteration as done (their tool calls ended)
  for (const a of state.agents) if (a.status === 'working') a.status = 'done';
  state.phase = derivePhase();
  pushFeed('system', '🔁', `Supervisor iteration ${state.iteration} / ${MAX_ITERS} starting…`);
  broadcast();

  const useInit = runOpts.firstIsInit && state.iteration === 1;
  const prompt = useInit ? initPrompt(runOpts.descriptionPath) : resumePrompt(runOpts.descriptionPath);
  const logFile = path.join(runOpts.workspace, '.claude', 'logs', `iteration_${state.iteration}.jsonl`);

  const child = spawnClaude(prompt, runOpts.workspace, logFile);
  currentChild = child;
  child.on('close', () => {
    currentChild = null;
    pollLedger();
    if (fs.existsSync(runOpts.marker)) return finish('complete', 'Project complete.');
    if (stopRequested) return finish('stopped', 'Stopped by you.');
    setTimeout(iterate, 1500);
  });
}

function finish(status, text) {
  state.status = status;
  state.statusText = text || '';
  for (const a of state.agents) if (a.status === 'working') a.status = 'done';
  if (status === 'complete') { state.progress = 100; state.phase = 'Complete'; }
  pushFeed('system', status === 'complete' ? '🎉' : 'ℹ️', text || status);
  broadcast();
}

// -------------------------------------------------------------------------
// Project setup helpers
// -------------------------------------------------------------------------
function slugify(s) {
  let out = String(s || '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40)
    .replace(/-+$/g, '');
  return out || 'project';
}
function uniqueDir(base) {
  let slug = base, n = 1;
  while (fs.existsSync(path.join(PROJECTS_DIR, slug))) { n += 1; slug = base + '-' + n; }
  return slug;
}

function startProject(opts) {
  // opts: {mode:'text'|'file'|'folder', description, srcPath, name}
  if (state.active && state.status === 'running') {
    throw new Error('A project is already running. Stop it before starting a new one.');
  }
  fs.mkdirSync(PROJECTS_DIR, { recursive: true });

  let nameSource = opts.name;
  if (!nameSource) {
    if (opts.mode === 'text') nameSource = (opts.description || '').split('\n')[0];
    else nameSource = path.basename(opts.srcPath || 'project').replace(/\.[^.]+$/, '');
  }
  const slug = uniqueDir(slugify(nameSource));
  const workspace = path.join(PROJECTS_DIR, slug);
  fs.mkdirSync(path.join(workspace, '.claude', 'state'), { recursive: true });
  fs.mkdirSync(path.join(workspace, '.claude', 'logs'), { recursive: true });

  let descriptionPath;
  if (opts.mode === 'text') {
    descriptionPath = path.join(workspace, 'IDEA.md');
    fs.writeFileSync(descriptionPath, opts.description || '');
  } else if (opts.mode === 'file') {
    if (!fs.existsSync(opts.srcPath) || fs.statSync(opts.srcPath).isDirectory()) {
      throw new Error('Description file not found: ' + opts.srcPath);
    }
    const ext = path.extname(opts.srcPath) || '.md';
    descriptionPath = path.join(workspace, 'IDEA' + ext);
    fs.copyFileSync(opts.srcPath, descriptionPath);
  } else if (opts.mode === 'folder') {
    if (!fs.existsSync(opts.srcPath) || !fs.statSync(opts.srcPath).isDirectory()) {
      throw new Error('Description folder not found: ' + opts.srcPath);
    }
    descriptionPath = path.join(workspace, 'idea');
    fs.cpSync(opts.srcPath, descriptionPath, { recursive: true });
  } else {
    throw new Error('Unknown mode: ' + opts.mode);
  }

  const meta = {
    name: nameSource ? nameSource.trim().slice(0, 80) : slug,
    slug, mode: opts.mode, descriptionPath, createdAt: Date.now(),
  };
  fs.writeFileSync(path.join(workspace, 'project.json'), JSON.stringify(meta, null, 2));

  beginRun({ workspace, descriptionPath, firstIsInit: true, meta });
  return meta;
}

function resumeProject(slug) {
  const workspace = path.join(PROJECTS_DIR, slug);
  const metaFile = path.join(workspace, 'project.json');
  if (!fs.existsSync(metaFile)) throw new Error('Project not found: ' + slug);
  const meta = JSON.parse(fs.readFileSync(metaFile, 'utf8'));
  // marker may already exist -> still allow a resume that simply confirms completion
  beginRun({ workspace, descriptionPath: meta.descriptionPath, firstIsInit: false, meta });
  return meta;
}

function beginRun({ workspace, descriptionPath, firstIsInit, meta }) {
  // reset live state for the new run
  state = freshState();
  state.active = true;
  state.status = 'running';
  state.startedAt = Date.now();
  state.project = {
    name: meta.name, slug: meta.slug, workspace,
    descriptionPath, mode: meta.mode, goal: '',
  };
  lastTasksMtime = 0;
  stopRequested = false;
  runOpts = { workspace, descriptionPath, firstIsInit, marker: path.join(workspace, '.claude', 'state', 'PROJECT_COMPLETE') };
  pushFeed('system', '🚀', `Launching "${meta.name}" in projects/${meta.slug}/`);
  broadcast();
  iterate();
}

function stopProject() {
  stopRequested = true;
  if (currentChild) {
    try { currentChild.kill(); } catch (_) {}
  } else {
    finish('stopped', 'Stopped by you.');
  }
}

function listProjects() {
  if (!fs.existsSync(PROJECTS_DIR)) return [];
  const out = [];
  for (const entry of fs.readdirSync(PROJECTS_DIR, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const ws = path.join(PROJECTS_DIR, entry.name);
    let meta = { name: entry.name, slug: entry.name };
    try { meta = Object.assign(meta, JSON.parse(fs.readFileSync(path.join(ws, 'project.json'), 'utf8'))); } catch (_) {}
    let progress = 0, total = 0, done = 0, goal = '';
    let updatedAt = meta.createdAt || 0;
    try {
      const tf = path.join(ws, '.claude', 'state', 'tasks.json');
      const stt = fs.statSync(tf);
      updatedAt = Math.max(updatedAt, stt.mtimeMs);
      const data = JSON.parse(fs.readFileSync(tf, 'utf8'));
      goal = data.goal || '';
      if (Array.isArray(data.tasks)) {
        total = data.tasks.length;
        done = data.tasks.filter((t) => t.status === 'done').length;
        progress = total ? Math.round((done / total) * 100) : 0;
      }
    } catch (_) {}
    const complete = fs.existsSync(path.join(ws, '.claude', 'state', 'PROJECT_COMPLETE'));
    const isActive = state.active && state.project && state.project.slug === meta.slug && state.status === 'running';
    let status = 'not-started';
    if (complete) status = 'complete';
    else if (isActive) status = 'running';
    else if (total > 0) status = 'interrupted';
    out.push({
      slug: meta.slug, name: meta.name, mode: meta.mode, goal,
      createdAt: meta.createdAt || 0, updatedAt, path: ws,
      progress, total, done, complete, status,
    });
  }
  out.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  return out;
}

// -------------------------------------------------------------------------
// Launch / open helpers (for the "your project is ready" experience)
// -------------------------------------------------------------------------
function safeProjectDir(slug) {
  const ws = path.join(PROJECTS_DIR, String(slug || ''));
  if (!ws.startsWith(PROJECTS_DIR + path.sep)) return null;
  if (!fs.existsSync(ws) || !fs.statSync(ws).isDirectory()) return null;
  return ws;
}

function getLaunchInfo(slug) {
  const ws = safeProjectDir(slug);
  if (!ws) return { launchable: false, kind: 'other', human_instructions: 'Project not found.' };
  // The friendly HOW_TO_RUN.md is always attached (when present) as a fallback guide.
  let howto = '';
  try { howto = fs.readFileSync(path.join(ws, 'HOW_TO_RUN.md'), 'utf8').slice(0, 12000); } catch (_) {}
  const has = (f) => fs.existsSync(path.join(ws, f));

  let info;
  // 1) Prefer the descriptor the Supervisor wrote.
  try {
    info = JSON.parse(fs.readFileSync(path.join(ws, '.claude', 'state', 'launch.json'), 'utf8'));
    info._source = 'supervisor';
  } catch (_) {
    // 2) Fall back to light auto-detection.
    if (has('index.html')) {
      info = { launchable: true, kind: 'web-static', entry: 'index.html', open_path: 'index.html',
        human_instructions: howto || 'This is a website. Click "Open the website" to view it.', _source: 'auto' };
    } else if (has('package.json')) {
      let scripts = {};
      try { scripts = (JSON.parse(fs.readFileSync(path.join(ws, 'package.json'), 'utf8')).scripts) || {}; } catch (_) {}
      const startScript = scripts.dev ? 'npm run dev' : (scripts.start ? 'npm start' : null);
      info = { launchable: !!startScript, kind: 'web-server', entry: 'package.json',
        install: ['npm install'], start: startScript ? [startScript] : [], open_url: 'http://localhost:3000',
        human_instructions: howto || 'This app runs a small web server. Click "Launch project" — a window opens and installs/starts it, then your browser opens.', _source: 'auto' };
    } else if (has('requirements.txt') || has('app.py') || has('main.py') || has('manage.py')) {
      const entry = has('manage.py') ? 'manage.py' : (has('app.py') ? 'app.py' : 'main.py');
      info = { launchable: false, kind: 'web-server', entry,
        human_instructions: howto || ('This is a Python project. See HOW_TO_RUN.md for steps. Main file: ' + entry + '.'), _source: 'auto' };
    } else {
      info = { launchable: false, kind: 'other', entry: '',
        human_instructions: howto || 'Open the project folder and read README.md / HOW_TO_RUN.md for what to do next.', _source: 'auto' };
    }
  }
  info.howto_md = howto;       // full HOW_TO_RUN.md, shown as a fallback guide
  info.has_howto = !!howto;
  return info;
}

function openInFileManager(ws) {
  try {
    if (process.platform === 'win32') spawn('explorer', [ws], { detached: true, stdio: 'ignore' }).unref();
    else if (process.platform === 'darwin') spawn('open', [ws], { detached: true, stdio: 'ignore' }).unref();
    else spawn('xdg-open', [ws], { detached: true, stdio: 'ignore' }).unref();
  } catch (_) {}
}

function runInTerminal(ws, commands) {
  const inner = commands.filter(Boolean).join(' && ');
  if (!inner) return;
  try {
    if (process.platform === 'win32') {
      const full = 'start "Run project" cmd /k "cd /d "' + ws + '" && ' + inner + '"';
      spawn(full, { shell: true, detached: true, stdio: 'ignore' }).unref();
    } else if (process.platform === 'darwin') {
      const script = 'tell application "Terminal" to do script "cd " & quoted form of "' + ws + '" & " && ' + inner.replace(/"/g, '\\"') + '"';
      spawn('osascript', ['-e', script], { detached: true, stdio: 'ignore' }).unref();
    } else {
      spawn('x-terminal-emulator', ['-e', 'bash', '-lc', 'cd "' + ws + '" && ' + inner + '; exec bash'], { detached: true, stdio: 'ignore' }).unref();
    }
  } catch (e) { slog('runInTerminal failed: ' + e.message); }
}

const MIME = { '.html': 'text/html', '.htm': 'text/html', '.css': 'text/css', '.js': 'text/javascript',
  '.mjs': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
  '.webp': 'image/webp', '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf',
  '.map': 'application/json', '.txt': 'text/plain', '.wasm': 'application/wasm', '.mp4': 'video/mp4',
  '.webm': 'video/webm', '.mp3': 'audio/mpeg' };

// -------------------------------------------------------------------------
// HTTP server
// -------------------------------------------------------------------------
function sendJson(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(body);
}
function readBody(req) {
  return new Promise((resolve) => {
    let b = '';
    req.on('data', (c) => { b += c; if (b.length > 5e6) req.destroy(); });
    req.on('end', () => { try { resolve(b ? JSON.parse(b) : {}); } catch (_) { resolve({}); } });
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const p = url.pathname;

  if (p === '/' || p === '/index.html') {
    fs.readFile(HTML_FILE, (err, data) => {
      if (err) { res.writeHead(500); res.end('run.html not found'); return; }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(data);
    });
    return;
  }

  if (p === '/healthz') {
    res.writeHead(200, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' });
    res.end('Agent1 server OK — port ' + PORT + '\n');
    return;
  }

  if (p === '/api/events') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    });
    res.write('retry: 2000\n\n');
    res.write('data: ' + JSON.stringify(state) + '\n\n');
    clients.add(res);
    const ka = setInterval(() => { try { res.write(':ka\n\n'); } catch (_) {} }, 20000);
    req.on('close', () => { clearInterval(ka); clients.delete(res); });
    return;
  }

  if (p === '/api/state') { sendJson(res, 200, state); return; }
  if (p === '/api/projects') { sendJson(res, 200, { projects: listProjects() }); return; }

  if (p === '/api/launch-info') {
    sendJson(res, 200, { info: getLaunchInfo(url.searchParams.get('slug')) });
    return;
  }
  if (p === '/api/open-folder' && req.method === 'POST') {
    const body = await readBody(req);
    const ws = safeProjectDir(body.slug);
    if (!ws) { sendJson(res, 404, { ok: false, error: 'Project not found.' }); return; }
    openInFileManager(ws);
    sendJson(res, 200, { ok: true, path: ws });
    return;
  }
  if (p === '/api/launch-run' && req.method === 'POST') {
    const body = await readBody(req);
    const ws = safeProjectDir(body.slug);
    if (!ws) { sendJson(res, 404, { ok: false, error: 'Project not found.' }); return; }
    const info = getLaunchInfo(body.slug);
    if (info.kind === 'web-static' && info.open_path) {
      // open via our own static preview server — works for sites that use relative paths
      const previewUrl = `http://127.0.0.1:${PORT}/preview/${encodeURIComponent(body.slug)}/`;
      openBrowser(previewUrl);
      sendJson(res, 200, { ok: true, opened: previewUrl });
      return;
    }
    if (Array.isArray(info.start) && info.start.length) {
      runInTerminal(ws, (info.install || []).concat(info.start));
      if (info.open_url) setTimeout(() => openBrowser(info.open_url), 6000);
      sendJson(res, 200, { ok: true, started: true, open_url: info.open_url || '' });
      return;
    }
    sendJson(res, 200, { ok: false, error: 'This project has no automatic launch — see the instructions.' });
    return;
  }

  // static preview of a built project (for plain websites)
  if (p.startsWith('/preview/')) {
    const rest = decodeURIComponent(p.slice('/preview/'.length));
    const slug = rest.split('/')[0];
    const ws = safeProjectDir(slug);
    if (!ws) { res.writeHead(404); res.end('project not found'); return; }
    let sub = rest.slice(slug.length + 1) || 'index.html';
    let fp = path.join(ws, sub);
    if (!fp.startsWith(ws)) { res.writeHead(403); res.end('forbidden'); return; }
    try {
      if (fs.existsSync(fp) && fs.statSync(fp).isDirectory()) fp = path.join(fp, 'index.html');
      const data = fs.readFileSync(fp);
      res.writeHead(200, { 'Content-Type': MIME[path.extname(fp).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-store' });
      res.end(data);
    } catch (_) { res.writeHead(404); res.end('not found'); }
    return;
  }

  if (p === '/api/start' && req.method === 'POST') {
    const body = await readBody(req);
    try {
      const meta = startProject(body);
      sendJson(res, 200, { ok: true, meta });
    } catch (e) { sendJson(res, 400, { ok: false, error: e.message }); }
    return;
  }
  if (p === '/api/resume' && req.method === 'POST') {
    const body = await readBody(req);
    try {
      const meta = resumeProject(body.slug);
      sendJson(res, 200, { ok: true, meta });
    } catch (e) { sendJson(res, 400, { ok: false, error: e.message }); }
    return;
  }
  if (p === '/api/stop' && req.method === 'POST') {
    stopProject();
    sendJson(res, 200, { ok: true });
    return;
  }

  res.writeHead(404); res.end('not found');
});

function openBrowser(url) {
  try {
    if (process.platform === 'win32') {
      // rundll32 opens the default browser without cmd/start quoting issues.
      const cp = spawn('rundll32', ['url.dll,FileProtocolHandler', url], { detached: true, stdio: 'ignore' });
      cp.on('error', () => {
        try { spawn('cmd', ['/c', 'start', '""', url], { detached: true, stdio: 'ignore' }).unref(); } catch (_) {}
      });
      cp.unref();
    } else if (process.platform === 'darwin') {
      spawn('open', [url], { detached: true, stdio: 'ignore' }).unref();
    } else {
      spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
    }
  } catch (_) {}
}

let listenResolve = null;
function listen(port, attempts) {
  server.once('error', (err) => {
    if (err.code === 'EADDRINUSE' && attempts > 0) {
      slog('Port ' + port + ' busy, trying ' + (port + 1) + '…');
      listen(port + 1, attempts - 1);
    } else {
      slog('FATAL server error: ' + (err && err.stack ? err.stack : err));
      slog('The dashboard could not start. See the error above.');
      // keep the process alive briefly so the window shows the error
      setTimeout(() => process.exit(1), 200);
    }
  });
  server.listen(port, '127.0.0.1', () => {
    PORT = port;
    try { fs.writeFileSync(path.join(DATA_DIR, '.agent1_port'), String(port)); } catch (_) {}
    const url = `http://127.0.0.1:${port}/`;
    slog('============================================================');
    slog('  Agent1 Control Room is LIVE at:  ' + url);
    slog('  Projects are built under:        ' + PROJECTS_DIR);
    slog('  Model: ' + MODEL + '   Max iterations: ' + MAX_ITERS);
    slog('============================================================');
    slog('  Leave this window open. Press Ctrl+C to shut down.');
    if (process.env.NO_OPEN !== '1') openBrowser(url);
    if (listenResolve) { listenResolve(port); listenResolve = null; }
  });
}

// Keep the event loop alive even if everything else is idle.
setInterval(() => {}, 1 << 30);

// Public API for embedding (e.g. the Electron desktop app):
//   const { start } = require('./server.js'); const port = await start({ noOpen: true });
function start(opts = {}) {
  if (opts.noOpen) process.env.NO_OPEN = '1';
  return new Promise((resolve) => { listenResolve = resolve; listen(PORT, 15); });
}
module.exports = { start };

// Only auto-launch when run directly (node server.js) — not when require()'d.
if (require.main === module) { start(); }
