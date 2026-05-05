#!/usr/bin/env node
import { program } from 'commander';
import { execSync, spawn } from 'child_process';
import { readFileSync, writeFileSync, appendFileSync, existsSync, mkdirSync, unlinkSync } from 'fs';
import { homedir } from 'os';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { randomUUID } from 'crypto';

const __dirname = dirname(fileURLToPath(import.meta.url));

// ─── Paths ────────────────────────────────────────────────────────────────────
const DATA_DIR = join(homedir(), '.cclipper');
const HISTORY_FILE = join(DATA_DIR, 'history.jsonl');
const SNIPPETS_FILE = join(DATA_DIR, 'snippets.json');
const PID_FILE = join(DATA_DIR, 'daemon.pid');
const LOG_FILE = join(DATA_DIR, 'daemon.log');

// ─── ANSI colours ─────────────────────────────────────────────────────────────
const C = {
  reset:  '\x1b[0m',
  bold:   '\x1b[1m',
  dim:    '\x1b[2m',
  cyan:   '\x1b[36m',
  green:  '\x1b[32m',
  yellow: '\x1b[33m',
  red:    '\x1b[31m',
  blue:   '\x1b[34m',
  magenta:'\x1b[35m',
};
const c = (color, str) => `${C[color]}${str}${C.reset}`;

// ─── Helpers ──────────────────────────────────────────────────────────────────
function ensureDataDir() {
  if (!existsSync(DATA_DIR)) mkdirSync(DATA_DIR, { recursive: true });
}

function readHistory() {
  ensureDataDir();
  if (!existsSync(HISTORY_FILE)) return [];
  const lines = readFileSync(HISTORY_FILE, 'utf8').trim().split('\n').filter(Boolean);
  return lines.map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
}

function writeHistory(entries) {
  ensureDataDir();
  writeFileSync(HISTORY_FILE, entries.map(e => JSON.stringify(e)).join('\n') + (entries.length ? '\n' : ''), 'utf8');
}

function readSnippets() {
  ensureDataDir();
  if (!existsSync(SNIPPETS_FILE)) return {};
  try { return JSON.parse(readFileSync(SNIPPETS_FILE, 'utf8')); } catch { return {}; }
}

function writeSnippets(snips) {
  ensureDataDir();
  writeFileSync(SNIPPETS_FILE, JSON.stringify(snips, null, 2), 'utf8');
}

function getClipboard() {
  try { return execSync('pbpaste', { encoding: 'utf8' }); } catch { return ''; }
}

function truncate(str, len = 60) {
  const oneLine = str.replace(/\n/g, '↵').replace(/\t/g, '→');
  return oneLine.length > len ? oneLine.slice(0, len - 1) + '…' : oneLine;
}

function fmtDate(iso) {
  const d = new Date(iso);
  const now = new Date();
  const diffMs = now - d;
  const diffSec = Math.floor(diffMs / 1000);
  if (diffSec < 60) return `${diffSec}s ago`;
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return d.toLocaleDateString() + ' ' + d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function resolveEntry(entries, ref) {
  // Try numeric index first (1-based, most recent first)
  const idx = parseInt(ref, 10);
  if (!isNaN(idx) && idx >= 1 && idx <= entries.length) {
    const sorted = [...entries].sort((a, b) => new Date(b.ts) - new Date(a.ts));
    return sorted[idx - 1];
  }
  // Try UUID match
  return entries.find(e => e.id === ref || e.id.startsWith(ref));
}

function daemonRunning() {
  if (!existsSync(PID_FILE)) return null;
  const pid = parseInt(readFileSync(PID_FILE, 'utf8').trim(), 10);
  if (isNaN(pid)) return null;
  try { process.kill(pid, 0); return pid; } catch { return null; }
}

// ─── Daemon loop (runs when NODE_ENV=cclipper-daemon) ────────────────────────
if (process.env.CCLIPPER_DAEMON === '1') {
  ensureDataDir();
  writeFileSync(PID_FILE, String(process.pid), 'utf8');

  const log = (msg) => {
    const line = `[${new Date().toISOString()}] ${msg}\n`;
    try { appendFileSync(LOG_FILE, line); } catch {}
  };

  log(`Daemon started, PID=${process.pid}`);

  const MAX_ENTRIES = 500;
  let lastContent = null;

  // Initialise lastContent from most recent history entry
  const initial = readHistory();
  if (initial.length > 0) {
    const sorted = [...initial].sort((a, b) => new Date(b.ts) - new Date(a.ts));
    lastContent = sorted[0].content;
  }

  const poll = () => {
    try {
      const content = getClipboard();
      if (content === '') return;
      if (content === lastContent) return;
      lastContent = content;

      // Skip if already in history (e.g. written by `cclipper push`)
      const existing = readHistory().sort((a, b) => new Date(b.ts) - new Date(a.ts))[0];
      if (existing && existing.content === content) return;

      const entry = {
        id: randomUUID(),
        ts: new Date().toISOString(),
        content,
        source: 'clipboard',
      };

      appendFileSync(HISTORY_FILE, JSON.stringify(entry) + '\n', 'utf8');
      log(`Saved entry id=${entry.id} len=${content.length}`);

      // Cap at MAX_ENTRIES (keep pinned entries regardless)
      const all = readHistory();
      if (all.length > MAX_ENTRIES) {
        const pinned = all.filter(e => e.pinned);
        const unpinned = all.filter(e => !e.pinned).sort((a, b) => new Date(a.ts) - new Date(b.ts));
        const trimmed = unpinned.slice(unpinned.length - (MAX_ENTRIES - pinned.length));
        writeHistory([...pinned, ...trimmed].sort((a, b) => new Date(a.ts) - new Date(b.ts)));
      }
    } catch (err) {
      log(`Poll error: ${err.message}`);
    }
  };

  setInterval(poll, 500);

  const cleanup = () => {
    log('Daemon stopping');
    try { unlinkSync(PID_FILE); } catch {}
    process.exit(0);
  };
  process.on('SIGTERM', cleanup);
  process.on('SIGINT', cleanup);

  // Keep alive
  process.stdin && process.stdin.resume && process.stdin.resume();
} else {
  // ─── CLI ───────────────────────────────────────────────────────────────────

  program
    .name('cclipper')
    .description('macOS clipboard manager for Claude Code')
    .version('1.0.0');

  // ── start ──────────────────────────────────────────────────────────────────
  program
    .command('start')
    .description('Start the clipboard daemon in the background')
    .action(() => {
      const running = daemonRunning();
      if (running) {
        console.log(c('yellow', `Daemon already running (PID ${running})`));
        process.exit(0);
      }
      ensureDataDir();
      const child = spawn(process.execPath, [process.argv[1]], {
        detached: true,
        stdio: ['ignore', 'ignore', 'ignore'],
        env: { ...process.env, CCLIPPER_DAEMON: '1' },
      });
      child.unref();
      // Give it a moment to write PID file
      setTimeout(() => {
        const pid = daemonRunning();
        if (pid) {
          console.log(c('green', `Daemon started (PID ${pid})`));
        } else {
          console.log(c('yellow', 'Daemon launched (PID file not yet written — check daemon.log if issues)'));
        }
      }, 300);
    });

  // ── stop ───────────────────────────────────────────────────────────────────
  program
    .command('stop')
    .description('Stop the clipboard daemon')
    .action(() => {
      const pid = daemonRunning();
      if (!pid) {
        console.log(c('yellow', 'Daemon is not running'));
        process.exit(0);
      }
      try {
        process.kill(pid, 'SIGTERM');
        console.log(c('green', `Daemon stopped (PID ${pid})`));
        try { unlinkSync(PID_FILE); } catch {}
      } catch (err) {
        console.error(c('red', `Failed to stop daemon: ${err.message}`));
        process.exit(1);
      }
    });

  // ── daemon (foreground, internal) ──────────────────────────────────────────
  program
    .command('daemon')
    .description('Run the daemon in the foreground (mostly for debugging)')
    .action(() => {
      const env = { ...process.env, CCLIPPER_DAEMON: '1' };
      const child = spawn(process.execPath, [process.argv[1]], {
        detached: false,
        stdio: 'inherit',
        env,
      });
      child.on('exit', (code) => process.exit(code ?? 0));
    });

  // ── list ───────────────────────────────────────────────────────────────────
  program
    .command('list')
    .alias('ls')
    .description('Show recent clipboard history')
    .option('-n, --limit <n>', 'Number of entries to show', '20')
    .option('-s, --search <term>', 'Filter entries by search term')
    .action((opts) => {
      const limit = parseInt(opts.limit, 10) || 20;
      let entries = readHistory().sort((a, b) => new Date(b.ts) - new Date(a.ts));
      if (opts.search) {
        const term = opts.search.toLowerCase();
        entries = entries.filter(e => e.content.toLowerCase().includes(term));
      }
      entries = entries.slice(0, limit);
      if (entries.length === 0) {
        console.log(c('dim', 'No clipboard history found.'));
        return;
      }
      console.log(c('bold', `\n  Clipboard History (${entries.length} entries)\n`));
      entries.forEach((entry, i) => {
        const idx = c('cyan', String(i + 1).padStart(3));
        const pin = entry.pinned ? c('yellow', ' ★') : '  ';
        const preview = c('reset', truncate(entry.content));
        const ts = c('dim', fmtDate(entry.ts));
        const idHint = c('dim', entry.id.slice(0, 8));
        console.log(`  ${idx}${pin}  ${preview}`);
        console.log(`       ${ts}  ${idHint}`);
      });
      console.log();
    });

  // ── get ────────────────────────────────────────────────────────────────────
  program
    .command('get <id>')
    .description('Print full content of a clipboard entry (by index or UUID prefix)')
    .action((ref) => {
      const entries = readHistory();
      const entry = resolveEntry(entries, ref);
      if (!entry) {
        console.error(c('red', `Entry not found: ${ref}`));
        process.exit(1);
      }
      process.stdout.write(entry.content);
      // ensure trailing newline only if stdout is a tty
      if (process.stdout.isTTY && !entry.content.endsWith('\n')) process.stdout.write('\n');
    });

  // ── save ───────────────────────────────────────────────────────────────────
  program
    .command('save <name>')
    .description('Save current clipboard content as a named snippet')
    .action((name) => {
      const content = getClipboard();
      if (!content) {
        console.error(c('red', 'Clipboard is empty — nothing to save.'));
        process.exit(1);
      }
      const snips = readSnippets();
      const existed = name in snips;
      snips[name] = { content, saved: new Date().toISOString() };
      writeSnippets(snips);
      console.log(c('green', `${existed ? 'Updated' : 'Saved'} snippet "${name}" (${content.length} chars)`));
    });

  // ── snippets ───────────────────────────────────────────────────────────────
  program
    .command('snippets')
    .description('List saved named snippets')
    .option('-s, --search <term>', 'Filter snippets by name or content')
    .action((opts) => {
      let snips = Object.entries(readSnippets());
      if (opts.search) {
        const term = opts.search.toLowerCase();
        snips = snips.filter(([name, v]) =>
          name.toLowerCase().includes(term) || v.content.toLowerCase().includes(term)
        );
      }
      if (snips.length === 0) {
        console.log(c('dim', 'No snippets found.'));
        return;
      }
      console.log(c('bold', `\n  Snippets (${snips.length})\n`));
      snips.forEach(([name, v]) => {
        const n = c('cyan', name.padEnd(20));
        const preview = c('reset', truncate(v.content));
        const ts = c('dim', fmtDate(v.saved));
        console.log(`  ${n}  ${preview}`);
        console.log(`  ${' '.repeat(20)}  ${ts}`);
      });
      console.log();
    });

  // ── snippet delete ─────────────────────────────────────────────────────────
  const snippetCmd = program.command('snippet').description('Manage snippets');
  snippetCmd
    .command('delete <name>')
    .description('Delete a named snippet')
    .action((name) => {
      const snips = readSnippets();
      if (!(name in snips)) {
        console.error(c('red', `Snippet not found: ${name}`));
        process.exit(1);
      }
      delete snips[name];
      writeSnippets(snips);
      console.log(c('green', `Deleted snippet "${name}"`));
    });

  // ── clear ──────────────────────────────────────────────────────────────────
  program
    .command('clear')
    .description('Clear clipboard history (pinned entries are kept)')
    .action(() => {
      const entries = readHistory();
      const pinned = entries.filter(e => e.pinned);
      writeHistory(pinned);
      const cleared = entries.length - pinned.length;
      console.log(c('green', `Cleared ${cleared} history entries.`) +
        (pinned.length ? c('dim', ` (${pinned.length} pinned entries kept)`) : ''));
    });

  // ── pin ────────────────────────────────────────────────────────────────────
  program
    .command('pin <id>')
    .description('Pin an entry so it survives clear (by index or UUID prefix)')
    .action((ref) => {
      const entries = readHistory();
      const entry = resolveEntry(entries, ref);
      if (!entry) {
        console.error(c('red', `Entry not found: ${ref}`));
        process.exit(1);
      }
      entry.pinned = !entry.pinned;
      writeHistory(entries);
      console.log(entry.pinned
        ? c('yellow', `Pinned entry ${entry.id.slice(0, 8)} ★`)
        : c('dim', `Unpinned entry ${entry.id.slice(0, 8)}`));
    });

  // ── status ─────────────────────────────────────────────────────────────────
  program
    .command('status')
    .description('Show daemon status and storage stats')
    .action(() => {
      const pid = daemonRunning();
      const entries = readHistory();
      const snippets = readSnippets();
      const pinned = entries.filter(e => e.pinned).length;

      console.log(c('bold', '\n  cclipper status\n'));
      console.log(`  Daemon:    ${pid ? c('green', `running (PID ${pid})`) : c('red', 'not running')}`);
      console.log(`  History:   ${c('cyan', String(entries.length))} entries${pinned ? ` (${pinned} pinned)` : ''}`);
      console.log(`  Snippets:  ${c('cyan', String(Object.keys(snippets).length))} saved`);
      console.log(`  Data dir:  ${c('dim', DATA_DIR)}`);
      console.log();
    });

  // ── hook ───────────────────────────────────────────────────────────────────
  program
    .command('hook')
    .description('Print Claude Code hooks config snippet and setup instructions')
    .action(() => {
      const hookSnippet = JSON.stringify({
        hooks: {
          PreToolUse: [
            {
              matcher: "",
              hooks: [
                {
                  type: "command",
                  command: "cclipper start 2>/dev/null; true"
                }
              ]
            }
          ]
        }
      }, null, 2);

      console.log(c('bold', '\n  Claude Code Hook Setup\n'));
      console.log('  Add the following to your Claude Code hooks configuration.');
      console.log('  Run ' + c('cyan', 'claude /hooks') + ' or edit ' + c('dim', '~/.claude/settings.json') + ' directly.\n');
      console.log(c('dim', '  ─────────────────────────────────────────────────────────'));
      console.log();

      // PostToolUse hook for clipboard capture
      const hooksConfig = {
        hooks: {
          Stop: [
            {
              matcher: "",
              hooks: [
                {
                  type: "command",
                  command: "cclipper start 2>/dev/null; true"
                }
              ]
            }
          ]
        }
      };

      console.log(c('yellow', '  Paste into ~/.claude/settings.json (merge with existing hooks if any):\n'));
      console.log('  ' + JSON.stringify(hooksConfig, null, 2).split('\n').join('\n  '));
      console.log();
      console.log(c('dim', '  ─────────────────────────────────────────────────────────'));
      console.log();
      console.log(c('bold', '  What this does:'));
      console.log('  • Ensures the cclipper daemon is running when Claude Code starts a session.');
      console.log('  • The daemon polls your macOS clipboard every 500ms and saves new entries.');
      console.log('  • All clipboard history is stored in ' + c('dim', '~/.cclipper/history.jsonl'));
      console.log();
      console.log(c('bold', '  Quick start:'));
      console.log('  1. ' + c('cyan', 'cclipper start') + '        — start the daemon now');
      console.log('  2. ' + c('cyan', 'cclipper list') + '         — browse history');
      console.log('  3. ' + c('cyan', 'cclipper get 1') + '        — print most recent entry');
      console.log('  4. ' + c('cyan', 'cclipper save mysnip') + '  — save clipboard as named snippet');
      console.log('  5. ' + c('cyan', 'cclipper status') + '       — show daemon & storage stats');
      console.log();
    });

  // ── push ───────────────────────────────────────────────────────────────────
  program
    .command('push [content]')
    .description('Push content to clipboard history (reads stdin if no arg). Used by Claude Code.')
    .option('-l, --label <label>', 'Short label shown in the GUI')
    .option('--no-copy', 'Skip writing to macOS clipboard')
    .action(async (content, opts) => {
      // Read from stdin if no positional arg
      if (!content) {
        const chunks = [];
        for await (const chunk of process.stdin) chunks.push(chunk);
        content = Buffer.concat(chunks).toString('utf8');
      }
      if (!content || !content.trim()) {
        console.error(c('red', 'Nothing to push — provide content as arg or via stdin.'));
        process.exit(1);
      }

      ensureDataDir();
      const entry = {
        id: randomUUID(),
        ts: new Date().toISOString(),
        content,
        source: 'claude',
        ...(opts.label ? { label: opts.label } : {}),
      };

      appendFileSync(HISTORY_FILE, JSON.stringify(entry) + '\n', 'utf8');

      // Also write to macOS clipboard so user can immediately Cmd+V
      if (opts.copy !== false) {
        try {
          execSync('pbcopy', { input: content });
        } catch {}
      }

      const preview = truncate(content, 60);
      console.log(c('magenta', '🤖 Pushed to cclipper') + (opts.label ? c('dim', ` [${opts.label}]`) : '') + '\n   ' + c('dim', preview));
    });

  // ── ui ─────────────────────────────────────────────────────────────────────
  program
    .command('ui')
    .description('Open the menubar GUI (launches Electron)')
    .action(() => {
      const guiPath = join(__dirname, 'gui.cjs');
      // Find electron binary relative to this package
      const electronBin = join(__dirname, '..', 'node_modules', '.bin', 'electron');
      if (!existsSync(electronBin)) {
        console.error(c('red', 'Electron not found. Run: npm install --prefix ' + join(__dirname, '..')));
        process.exit(1);
      }
      const child = spawn(electronBin, [guiPath], {
        detached: true,
        stdio: 'ignore',
        cwd: join(__dirname, '..'),
      });
      child.unref();
      console.log(c('green', 'cclipper UI launched'));
    });

  program.parse(process.argv);
}
