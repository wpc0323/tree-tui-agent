# tree-tui-agent

> A terminal AI agent whose conversation is a **branchable tree**, with every node bound to the **file state** at that moment — go back and both context and disk roll back together.

Verified on Windows only · not published to any package manager yet · English · [简体中文](README.zh-CN.md)

## Why

Linear agents make you choose: overwrite the last few turns, or start over and lose the work. Some tools added branchable conversations, but **switching back doesn't revert the code** — the model believes the files are what they were days ago. Branching without file state is cosmetic.

| | Typical tools | tree-tui-agent |
| --- | --- | --- |
| Conversation | Linear, text-only rollback | Branch at any node, siblings coexist |
| Files | Don't follow the conversation | Follow the node |
| Branch cost | Start over / manual stash | One keypress |

## Install

Requires [Bun](https://bun.sh) ≥ 1.2.

```bash
bun install && bun run dev               # run from source
bun run build && ./dist/tree-tui-agent   # or a single-file binary
```

The binary is ~128 MB (Bun runtime + OpenTUI native lib baked in), and runs on a machine with neither Node nor dependencies installed.

## Quick start

```ini
# .env — any OpenAI-compatible endpoint
OPENAI_BASE_URL=https://api.deepseek.com
OPENAI_API_KEY=sk-your-key
OPENAI_MODEL=deepseek-flash
OPENAI_THINKING=disabled
```

```bash
tree-tui-agent     # run inside the project you want it to work on
```

Then just talk to it. Reading files, running commands and writing files are tool calls — commands and writes always ask for confirmation first.

## Keys

| Key | Action |
| --- | --- |
| `Enter` | Send |
| `Ctrl+B` | Focus the tree (and leave it from fullscreen) |
| `Enter` (tree) | Open the fullscreen tree |
| `↑` `↓` (`k` `j`) | Move selection |
| `←` `→` (`h` `l`) | Collapse / expand |
| `Enter` (fullscreen) | Switch to the selected message, files included |
| `e` (tree) | Edit & resend: text back to input, sending forks a sibling |
| `Ctrl+L` | Session list (`↑↓` select, `Enter` switch, `Ctrl+N` new) |
| `Ctrl+P` | Model settings (endpoint, key, model) |
| `y` / `n` | Approve / reject a pending command or write |
| `Ctrl+C` | Quit |

## The tree

It lists **only your messages** — assistant replies don't get their own row. `●` is where you are, `│` the spine, `├─ └─` the branches. Only the selected row expands its content.

```
● you
│
├─ ○ you
│  │
│  ├─ ○ you
│  └─ ○ you
└─ ○ you
```

`Ctrl+B` then `Enter` opens the **fullscreen tree**: it starts centered on the current node and follows your selection, scrolling whenever that leaves the middle 50% of the screen.

Switching a branch **rolls the files back too** — the disk is aligned to that node's snapshot, deleting extras and restoring missing ones, with no drift from repeated switching.

## Configuration

| Variable | Purpose | Default |
| --- | --- | --- |
| `OPENAI_BASE_URL` | OpenAI-compatible endpoint, up to `/v1` | `https://api.openai.com/v1` |
| `OPENAI_API_KEY` | Key, **read only from env or `.env`** | required |
| `OPENAI_MODEL` | Model name | required |
| `OPENAI_TIMEOUT_MS` | Per-request timeout | `120000` |
| `OPENAI_THINKING` | `enabled` / `disabled`; empty = field not sent | empty |
| `OPENAI_CONTEXT_LIMIT` | Context budget (estimated tokens), compacts at 80% | `32000` |

`Ctrl+P` changes endpoint / key / model at runtime; it queries `/models` for candidates and writes `settings.json`, which takes precedence over `.env`.

**Risk rules** — dangerous commands get highlighted in the confirmation prompt. Rules live in `%LOCALAPPDATA%\tree-tui-agent\config.json` (`~/.config/tree-tui-agent/config.json` elsewhere); regex only, same `id` overrides, `enabled: false` hides the highlight but **keeps the prompt**. Format (with a JSON example) and rationale: [`AGENTS.md`](AGENTS.md) §6.1.

Sessions and snapshots live there too (`sessions.db`, `repos/`). A project can hold multiple sessions, grouped by recency. Snapshots skip `.gitignore`d files plus `.git/`, `node_modules/`, `.venv/`, `dist/` — **dependencies are never rolled back**.

## Limitations

- Dependencies and build output are **not** rolled back.
- **Unsaved editor buffers are not protected** — save before switching branches.
- Token counts are **estimated** (chars ÷ 2), so the compaction trigger is approximate.
- **Verified on Windows only**; the POSIX sandbox / process-group / symlink paths have not run on a real machine.

## Docs

Implementation constraints: [`AGENTS.md`](AGENTS.md) · decision log: [`docs/decisions.md`](docs/decisions.md) · dev commands: `bun run test`, `typecheck`, `lint` (tests must run under `bun test` — the UI needs OpenTUI's native FFI).

## License

MIT, see [LICENSE](LICENSE).
