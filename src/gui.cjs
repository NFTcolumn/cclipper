'use strict';

const { app, BrowserWindow, Tray, ipcMain, clipboard, nativeImage, screen } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');

// ─── Paths ────────────────────────────────────────────────────────────────────
const DATA_DIR = path.join(os.homedir(), '.cclipper');
const HISTORY_FILE = path.join(DATA_DIR, 'history.jsonl');
const SNIPPETS_FILE = path.join(DATA_DIR, 'snippets.json');

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
}

// ─── File I/O ─────────────────────────────────────────────────────────────────
function readHistory() {
  ensureDataDir();
  if (!fs.existsSync(HISTORY_FILE)) return [];
  const text = fs.readFileSync(HISTORY_FILE, 'utf8').trim();
  if (!text) return [];
  return text.split('\n')
    .filter(Boolean)
    .map(l => { try { return JSON.parse(l); } catch { return null; } })
    .filter(Boolean);
}

function writeHistory(entries) {
  ensureDataDir();
  const content = entries.map(e => JSON.stringify(e)).join('\n');
  fs.writeFileSync(HISTORY_FILE, content + (entries.length ? '\n' : ''), 'utf8');
}

function readSnippets() {
  ensureDataDir();
  if (!fs.existsSync(SNIPPETS_FILE)) return {};
  try { return JSON.parse(fs.readFileSync(SNIPPETS_FILE, 'utf8')); } catch { return {}; }
}

function writeSnippets(snips) {
  ensureDataDir();
  fs.writeFileSync(SNIPPETS_FILE, JSON.stringify(snips, null, 2), 'utf8');
}

function historyToArray(entries) {
  return [...entries]
    .sort((a, b) => new Date(b.ts) - new Date(a.ts))
    .slice(0, 200);
}

function snippetsToArray(snips) {
  return Object.entries(snips).map(([name, v]) => ({
    name,
    content: v.content,
    saved: v.saved,
  }));
}

// ─── App setup ────────────────────────────────────────────────────────────────
app.setName('cclipper');

// Hide from Dock — menubar only
if (app.dock) app.dock.hide();

// Prevent second instance
if (!app.requestSingleInstanceLock()) {
  app.quit();
}

let tray = null;
let win = null;

const PRELOAD_PATH = path.join(__dirname, 'preload.cjs');
const UI_PATH = path.join(__dirname, 'ui', 'index.html');

app.whenReady().then(() => {
  // ── Tray ──────────────────────────────────────────────────────────────────
  const icon = nativeImage.createEmpty();
  tray = new Tray(icon);
  tray.setTitle('📋');
  tray.setToolTip('cclipper — Clipboard Manager');

  // ── BrowserWindow ─────────────────────────────────────────────────────────
  win = new BrowserWindow({
    width: 380,
    height: 520,
    frame: false,
    resizable: false,
    show: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      preload: PRELOAD_PATH,
    },
  });

  win.loadFile(UI_PATH);

  // Hide when focus is lost
  win.on('blur', () => {
    win.hide();
  });

  // ── Tray click → toggle window ────────────────────────────────────────────
  tray.on('click', (event, bounds) => {
    if (win.isVisible()) {
      win.hide();
      return;
    }
    positionAndShow(bounds);
  });

  // right-click also shows (macOS convention)
  tray.on('right-click', (event, bounds) => {
    if (win.isVisible()) {
      win.hide();
      return;
    }
    positionAndShow(bounds);
  });

  // ── Polling ───────────────────────────────────────────────────────────────
  let lastHistoryMtime = 0;
  let lastSnippetsMtime = 0;

  const poll = () => {
    if (!win || win.isDestroyed()) return;

    try {
      if (fs.existsSync(HISTORY_FILE)) {
        const mtime = fs.statSync(HISTORY_FILE).mtimeMs;
        if (mtime !== lastHistoryMtime) {
          lastHistoryMtime = mtime;
          const data = historyToArray(readHistory());
          if (!win.isDestroyed()) win.webContents.send('history-update', data);
        }
      }
    } catch (_) {}

    try {
      if (fs.existsSync(SNIPPETS_FILE)) {
        const mtime = fs.statSync(SNIPPETS_FILE).mtimeMs;
        if (mtime !== lastSnippetsMtime) {
          lastSnippetsMtime = mtime;
          const data = snippetsToArray(readSnippets());
          if (!win.isDestroyed()) win.webContents.send('snippets-update', data);
        }
      }
    } catch (_) {}
  };

  setInterval(poll, 2000);
});

function positionAndShow(trayBounds) {
  const winBounds = win.getBounds();
  const display = screen.getDisplayNearestPoint({ x: trayBounds.x, y: trayBounds.y });
  const workArea = display.workArea;

  // Position below tray icon, centered horizontally on it
  let x = Math.round(trayBounds.x + trayBounds.width / 2 - winBounds.width / 2);
  let y = Math.round(trayBounds.y + trayBounds.height + 4);

  // Clamp to screen bounds
  if (x + winBounds.width > workArea.x + workArea.width) {
    x = workArea.x + workArea.width - winBounds.width - 4;
  }
  if (x < workArea.x) x = workArea.x + 4;
  if (y + winBounds.height > workArea.y + workArea.height) {
    // If tray is at bottom of screen, show above
    y = Math.round(trayBounds.y - winBounds.height - 4);
  }

  win.setPosition(x, y, false);
  win.show();
  win.focus();
}

// ─── IPC Handlers ─────────────────────────────────────────────────────────────

ipcMain.handle('get-history', () => {
  try {
    return historyToArray(readHistory());
  } catch {
    return [];
  }
});

ipcMain.handle('get-snippets', () => {
  try {
    return snippetsToArray(readSnippets());
  } catch {
    return [];
  }
});

ipcMain.handle('copy-to-clipboard', (_event, content) => {
  try {
    clipboard.writeText(content);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});

ipcMain.handle('delete-snippet', (_event, name) => {
  try {
    const snips = readSnippets();
    delete snips[name];
    writeSnippets(snips);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});

ipcMain.handle('pin-entry', (_event, id) => {
  try {
    const entries = readHistory();
    const entry = entries.find(e => e.id === id);
    if (!entry) return { ok: false, error: 'Entry not found' };
    entry.pinned = !entry.pinned;
    writeHistory(entries);
    return { ok: true, pinned: entry.pinned };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});

ipcMain.handle('delete-entry', (_event, id) => {
  try {
    const entries = readHistory().filter(e => e.id !== id);
    writeHistory(entries);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});

ipcMain.handle('clear-history', () => {
  try {
    const entries = readHistory().filter(e => e.pinned);
    writeHistory(entries);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});

ipcMain.handle('save-snippet', (_event, { name, content }) => {
  try {
    const snips = readSnippets();
    snips[name] = { content, saved: new Date().toISOString() };
    writeSnippets(snips);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});

app.on('window-all-closed', () => {
  // Don't quit — we're a menubar app
});
