// ============================================================
//  Agent1 Control Room — Electron desktop wrapper
//
//  Starts the embedded dashboard server and shows it in a real
//  app window. Projects are written to the user's Documents folder
//  (the app bundle itself is read-only).
// ============================================================
'use strict';

const { app, BrowserWindow, dialog, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const { spawnSync } = require('child_process');

// --- point the server at writable user folders BEFORE requiring it ---
const projectsDir = path.join(app.getPath('documents'), 'Agent1 Projects');
try { fs.mkdirSync(projectsDir, { recursive: true }); } catch (_) {}
process.env.AGENT1_PROJECTS_DIR = projectsDir;
process.env.AGENT1_DATA_DIR = app.getPath('userData');

const server = require('./server.js');

let win = null;

function onPath(cmd) {
  try {
    const finder = process.platform === 'win32' ? 'where' : 'which';
    return spawnSync(finder, [cmd], { encoding: 'utf8' }).status === 0;
  } catch (_) { return false; }
}

function checkPrereqs() {
  const missing = [];
  if (!onPath('claude')) missing.push('Claude Code CLI  (the "claude" command)');
  if (!onPath('git')) missing.push('git');
  if (!missing.length) return;
  const choice = dialog.showMessageBoxSync({
    type: 'warning',
    title: 'Agent1 — one-time setup needed',
    message: 'Agent1 builds projects using Claude Code, so it needs these installed first:',
    detail: '• ' + missing.join('\n• ') +
      '\n\nAfter installing, run "claude" once and sign in, then reopen Agent1.\n' +
      'Everything else works automatically.',
    buttons: ['Open download pages', 'Continue anyway'],
    defaultId: 0,
    cancelId: 1,
  });
  if (choice === 0) {
    shell.openExternal('https://claude.com/claude-code');
    shell.openExternal('https://git-scm.com/downloads');
  }
}

async function createWindow() {
  let port;
  try {
    port = await server.start({ noOpen: true });
  } catch (e) {
    dialog.showErrorBox('Agent1 failed to start', String(e && e.stack ? e.stack : e));
    app.quit();
    return;
  }
  win = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 920,
    minHeight: 600,
    backgroundColor: '#070b18',
    title: 'Agent1 Control Room',
    autoHideMenuBar: true,
    webPreferences: { contextIsolation: true, nodeIntegration: false },
  });
  // Open the static preview / external links in the system browser, not a new app window.
  win.webContents.setWindowOpenHandler(({ url }) => { shell.openExternal(url); return { action: 'deny' }; });
  win.loadURL('http://127.0.0.1:' + port + '/');
}

app.whenReady().then(() => {
  checkPrereqs();
  createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});

app.on('window-all-closed', () => { app.quit(); });
