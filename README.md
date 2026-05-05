# cclipper — Claude Clipper

**cclipper** (Claude Clipper) exists to eliminate sloppy copy in Claude Code. Instead of Claude printing something and telling you to "copy this," it pushes content directly into your clipboard — labeled, badged, and ready to paste. It also serves as a clipboard manager for agent sessions, so every clip Claude produces is tracked, searchable, and reusable across your workflow.

## Features

- **No more sloppy copy** — Claude pushes content to your clipboard directly via `cclipper push`, no manual copy needed
- **Agent clip history** — every clip Claude produces is saved with a 🤖 badge, label, and timestamp
- **Clipboard daemon** — also tracks everything you copy manually, polling every 500ms
- **Named snippets** — save and recall frequently used content by name
- **Pin entries** — keep important clips from being cleared
- **Electron GUI** — menubar app for browsing history visually
- **500-entry history** — JSONL storage at `~/.cclipper/history.jsonl`

## Install

```bash
git clone https://github.com/NFTcolumn/cclipper.git
cd cclipper
npm install
npm link        # makes `cclipper` available globally
```

## Usage

```bash
# Daemon
cclipper start          # start background daemon
cclipper stop           # stop daemon
cclipper status         # show daemon status and stats

# History
cclipper list           # show recent clipboard history
cclipper list -n 50     # show last 50 entries
cclipper list -s foo    # search history for "foo"
cclipper get 1          # print most recent entry
cclipper get <uuid>     # print entry by UUID prefix

# Snippets
cclipper save mysnip    # save current clipboard as named snippet
cclipper snippets       # list all snippets
cclipper snippet delete mysnip

# Clipboard
cclipper push "hello"           # push content to clipboard
printf '%s' 'text' | cclipper push --label "my label"  # pipe content
cclipper pin 1                  # toggle pin on entry #1
cclipper clear                  # clear history (pinned entries kept)

# GUI
cclipper ui             # open Electron menubar app
```

## Claude Code Integration

Add cclipper to your Claude Code hooks so it auto-starts with each session:

```bash
cclipper hook   # prints the config snippet to paste into ~/.claude/settings.json
```

Or manually add to `~/.claude/settings.json`:

```json
{
  "hooks": {
    "Stop": [{
      "matcher": "",
      "hooks": [{ "type": "command", "command": "cclipper start 2>/dev/null; true" }]
    }]
  }
}
```

Then add to your `~/.claude/CLAUDE.md`:

```
cclipper is installed globally. Any time you would say "copy this", use:
printf '%s' 'content' | cclipper push --label "short description"
```

Once configured, Claude will push code, commands, tokens, and config values directly into your clipboard instead of asking you to copy them.

## Data

All data is stored in `~/.cclipper/`:

| File | Contents |
|---|---|
| `history.jsonl` | Clipboard entries (one JSON object per line) |
| `snippets.json` | Named snippets |
| `daemon.pid` | PID of the running daemon |
| `daemon.log` | Daemon logs |

## Requirements

- macOS (uses `pbcopy` / `pbpaste`)
- Node.js 18+
- Electron (bundled via `npm install`, only needed for the GUI)

## License

MIT
