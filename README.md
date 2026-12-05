# tree-tui-agent

> An AI agent that lives in your terminal. The conversation is a **branchable tree**, and every node is bound to the **file state** at that moment — go back to an old node and both the context and the files on disk roll back with it.

**Status: usable, but only verified on Windows.** Not published to any package manager yet.

English · [简体中文](README.zh-CN.md)

---

## Why this exists

Terminal coding agents are almost all **linear**: to try a different approach you either overwrite the last few turns or start a new session, losing everything you already worked through.

Some tools added branching conversations, but only for the conversation half — **switching back to an old branch does not revert the code**. The model then believes the files are what they were three days ago, when in fact they were edited since. Once the context and the disk disagree, branching is cosmetic.

This project binds the two together:

| Dimension | Typical tools | tree-tui-agent |
| --- | --- | --- |
| Conversation | Linear, text-only rollback | Branch at any node, sibling branches coexist |
| File state | Does not follow the conversation | Follows the node; switch and the disk matches the context |
| Cost of branching | Start over or stash by hand | One keypress |

The trade-offs behind each decision are documented in [`docs/decisions.md`](docs/decisions.md).

---

## Install

Requires [Bun](https://bun.sh) ≥ 1.2. Two ways:

**Option 1: run from source**

```bash
git clone <repo-url> && cd tree-tui-agent
bun install
bun run dev
```

**Option 2: compile a single-file binary**

```bash
bun run build          # produces dist/tree-tui-agent (.exe on Windows)
./dist/tree-tui-agent
```

The binary is about **128 MB** — the Bun runtime and OpenTUI's native library are baked in. In exchange you can copy it to any machine and run it: no Node, no `install` step. Verified to render the UI from an empty directory.

---

## Quick start

```bash
# 1. Set up a model endpoint (any OpenAI-compatible one); .env is the easiest
cp .env.example .env
```

```ini
# .env
OPENAI_BASE_URL=https://api.deepseek.com
OPENAI_API_KEY=sk-your-key
OPENAI_MODEL=deepseek-flash
OPENAI_THINKING=disabled
```

```bash
# 2. Start it inside the project you want to work on
tree-tui-agent
```

Then just talk to it, e.g. "look at the scripts in package.json and add a lint script". When the model needs to read a file, run a command, or write a file, it issues a tool call — commands and writes always pop a confirmation prompt first.

---

## Configuration

| Variable | Purpose | Default |
| --- | --- | --- |
| `OPENAI_BASE_URL` | OpenAI-compatible endpoint, up to the `/v1` level | `https://api.openai.com/v1` |
| `OPENAI_API_KEY` | API key, **read only from the environment or `.env`** | none (required) |
| `OPENAI_MODEL` | Model name | none (required) |
| `OPENAI_TIMEOUT_MS` | Per-request timeout in milliseconds | `120000` |
| `OPENAI_THINKING` | Thinking mode `enabled` / `disabled`; omitted means the field is not sent | empty |
| `OPENAI_CONTEXT_LIMIT` | Context budget in estimated tokens; compaction triggers at 80% | `32000` |

`OPENAI_THINKING` is a DeepSeek extension. Leaving it empty omits the field entirely, so a strict compatible endpoint will not reject it as unknown. DeepSeek enables thinking by default and the agent calls the model every turn, so setting `disabled` is recommended.

### Changing the model from inside the app

Press `Ctrl+P` to open the settings panel and edit the **endpoint, key, and model**. On open it queries the endpoint's `/models` and lists the available names so you can pick one. `Tab` moves between fields, `Enter` saves, `Esc` or a second `Ctrl+P` closes.

Changes apply **immediately** — no restart. They are written to `settings.json`, which takes precedence over `.env`: `.env` is the default, the UI wins once you have changed something.

### Risk rules (optional)

Before running a command or writing a file you get a confirmation prompt; dangerous operations are additionally highlighted in red with a reason. The rules live in your user data directory, so you don't have to touch code:

- Windows: `%LOCALAPPDATA%\tree-tui-agent\config.json`
- Other platforms: `~/.config/tree-tui-agent/config.json`

```json
{
  "enabled": true,
  "rules": [
    {
      "id": "no-touch-dist",
      "level": "danger",
      "reason": "don't touch build output",
      "target": "command",
      "pattern": "(^|[;&|]|\\n)\\s*(rm|mv)\\s+[^\\n]*\\bdist\\b"
    },
    {
      "id": "sudo",
      "level": "danger",
      "reason": "I'll handle this one myself",
      "target": "command",
      "pattern": "(^|[;&|]|\\n)\\s*sudo\\s+"
    }
  ]
}
```

A rule with the same `id` overrides a built-in one; a new `id` is appended. `enabled: false` only turns off the *highlighting* — **the confirmation prompt still appears**. Rules are regex-only: no scripts, no natural language. The verdict has to be deterministic.

### Where data lives

Sessions and file snapshots live in your user data directory, not in the project:

- Windows: `%LOCALAPPDATA%\tree-tui-agent\`
- Other platforms: `~/.config/tree-tui-agent/`

`sessions.db` holds the conversation trees (restored on restart), `settings.json` holds model settings changed in the UI, and `repos/` holds one snapshot repository per project.

**A project can have multiple sessions**, grouped by recency (today / yesterday / last 7 days / last 30 days / older), titled automatically with the first message. Switching sessions also switches the file state to that session's snapshot. Snapshots only include files not ignored by the project's `.gitignore`, and always skip `.git/`, `node_modules/`, `.venv/`, `dist/`. **Dependencies are never rolled back** — `node_modules` stays untouched across branch switches.

---

## Usage

| Key | Action |
| --- | --- |
| `Enter` | Send input |
| `Ctrl+B` | Toggle focus between input and session tree; in fullscreen tree, leaves it |
| `Enter` (tree focused) | Open the fullscreen session tree |
| `↑` / `↓` (or `k` / `j`) | Move selection |
| `←` / `→` (or `h` / `l`) | Collapse / expand the selected node |
| `Enter` (fullscreen tree) | Switch to the selected node; returns to the main view afterwards |
| `e` (tree) | Edit and resend: the text goes back into the input, sending creates a sibling branch |
| `Ctrl+L` | Open/close the session list (`↑↓` to select, `Enter` to switch, `Ctrl+N` to create) |
| `Ctrl+P` | Open/close model settings (endpoint, key, model) |
| `y` / `n` | Approve or reject a pending command or file write |
| `Ctrl+C` | Quit |

Three panes: session tree on the left, conversation in the middle, input at the bottom.

The tree **only lists your own messages** — assistant replies don't get their own row. Each row carries a role marker and connectors; content appears on demand:

```
● you
│
├─ ○ you
│  │
│  ├─ ○ you
│  └─ ○ you
└─ ○ you
```

`●` is the current message, `│` is the spine, `├─` / `└─` are branches.

Press `Ctrl+B` then `Enter` to open the **fullscreen tree** — long sessions become readable there. It opens already centered on the current node, and the viewport follows your selection: once the selected row leaves the middle 50% of the screen the view scrolls, so distant nodes slide out and previously hidden ones slide in.

**Only the selected row expands its content** (one line, truncated to width), and it collapses when you move away. With many branches, text never drowns the structure.

Three ways to use it:

1. **Switch to a message**: select it in the fullscreen tree and press `Enter` — you are back at that point in time, and the files roll back too
2. **Edit and resend**: press `e`, the original text returns to the input, sending creates a sibling branch
3. **Side-by-side branches**: several messages can share one parent and coexist in the tree, switchable at any time

Switching branches **rolls the files back as well**: the disk is aligned to that node's snapshot, deleting extras and restoring missing ones, with no drift from repeated switching.

---

## Limitations (read before relying on it)

- **Dependencies and build output are not rolled back.** Ignored files such as `node_modules` and `dist` are outside the snapshot.
- **Unsaved editor buffers are not protected.** Buffers live in memory, not on disk; saving in your editor after a branch switch will overwrite the rolled-back result. Save before switching.
- **Token counts are estimated** (characters ÷ 2, deliberately overestimating). No tokenizer is bundled, so the compaction trigger is approximate.
- **Verified on Windows only.** The POSIX branches of the sandbox, process-group killing, and symlink restoration are written but have not been exercised on a real Linux/macOS machine.

---

## How it works

Two sentences:

1. **Session tree**: each node stores only its own message, never "the whole history at that time". The context sent to the model is rebuilt by walking `parent_id` from the current node back to the root — so sibling branches are invisible to each other by construction.
2. **File snapshots**: each node's file tree is stored as a git `tree` object via plumbing, with `refs/nodes/<node-id>` pointing straight at it (no commit is created). Restoring aligns by manifest: compute what's there, delete what the target lacks, write back the rest.

Implementation constraints are in [`AGENTS.md`](AGENTS.md) sections 5 and 6; the reasoning behind each decision is in [`docs/decisions.md`](docs/decisions.md).

---

## Roadmap

- [x] Project skeleton and documentation
- [x] API configuration and example config file
- [x] Call the model once and render the reply
- [x] Three-pane TUI with multi-turn conversation (messages stored as a tree from the start)
- [x] Agent loop and file-reading tool
- [x] Sandbox: confine to the working directory
- [x] Command tool with pre-execution confirmation
- [x] File-writing tool with diff display
- [x] Danger detection (pluggable rules)
- [x] Context compaction
- [x] Session tree view and branching interaction
- [x] File snapshots with rollback on switch
- [x] Session persistence and multiple sessions
- [x] Packaging and release preparation

Known TODOs: demo GIF, real POSIX verification, editor buffer protection.

---

## Development

```bash
bun install
bun run dev         # development run
bun run build       # compile the single-file binary
bun run test        # full test suite (bun test)
bun run typecheck   # tsc --noEmit
bun run lint        # biome check
```

All tests run under `bun test`: the UI tests need OpenTUI's native FFI, which only exists in the Bun runtime. Vitest runs on Node and fails immediately.

---

## License

MIT, see [LICENSE](LICENSE).
