# MCP Server Catalog

24 servers, verified against current official docs/repos on **2026-06-17**.

- **6 FREE** — zero-config, no API key. Full ready-to-install snippets below; the
  installer writes these directly.
- **18 PRO** — need an API key / OAuth / remote setup. Listed here (so `--list` and
  `--check` know all 24) but the verified configs ship in the **Pro pack**:
  https://tuckertech7.gumroad.com/l/MCPSetupTool

Legend: ✅ official & active · 🧩 official-vendor/community active · 🗄️ archived (works, unmaintained)

Two config shapes:
- **stdio** (`command` + `args` + optional `env`) — runs locally via npx/uvx/docker.
- **remote** — Claude Code/Desktop use `"type": "http"` + `"url"`; **Cursor uses just `"url"`** (drop the `type` key).

---

## FREE — ready to install (the installer writes these)

### 1. Filesystem ✅
Read, write, and search files in directories you explicitly allow.
- Prereqs: Node 18+. List allowed dirs as args.
```json
"filesystem": { "command": "npx", "args": ["-y", "@modelcontextprotocol/server-filesystem", "/path/to/dir1", "/path/to/dir2"] }
```

### 2. Fetch ✅
Fetch a URL and return its contents as clean markdown.
- Prereqs: `uv` installed (`pip install uv`). No key.
```json
"fetch": { "command": "uvx", "args": ["mcp-server-fetch"] }
```

### 3. Memory ✅
Persistent knowledge-graph memory across sessions.
- Prereqs: Node 18+. Optional `MEMORY_FILE_PATH`.
```json
"memory": { "command": "npx", "args": ["-y", "@modelcontextprotocol/server-memory"] }
```

### 4. Time ✅
Current time and timezone conversion.
- Prereqs: `uv` installed. No key.
```json
"time": { "command": "uvx", "args": ["mcp-server-time"] }
```

### 5. Git ✅
Read, search, and manipulate a local Git repo (status/diff/log/commit).
- Prereqs: `uv` installed. Point `--repository` at your repo.
```json
"git": { "command": "uvx", "args": ["mcp-server-git", "--repository", "/path/to/repo"] }
```

### 6. Sequential Thinking ✅
A scratchpad tool for step-by-step structured reasoning.
- Prereqs: Node 18+. No key.
```json
"sequentialthinking": { "command": "npx", "args": ["-y", "@modelcontextprotocol/server-sequentialthinking"] }
```

---

## PRO — verified configs in the Pro pack

These need an API key, OAuth, or remote setup — exactly where a wrong config
silently fails to connect. The Pro pack ships each one verified, in the correct
shape per client, plus the live-replacement map for the archived ones and 12
months of re-verified updates: **https://tuckertech7.gumroad.com/l/MCPSetupTool**

`--check` and `--list` in this free tool already know all of these (names,
descriptions, archived/replacement status), so the checker catches them in your
config whether or not you own the Pro pack.

| # | Server | What it does | Setup | Status |
|---|---|---|---|---|
| 7  | GitHub | Repos, issues, PRs, code search | OAuth (hosted remote) | ✅ active (official `@modelcontextprotocol/server-github` is archived) |
| 8  | PostgreSQL | Query + index tuning + EXPLAIN + DB health | `DATABASE_URI` (uvx) | 🧩 replaces archived official Postgres server |
| 9  | SQLite | SQL against a local `.db` file | `--db-path` (uvx) | 🗄️ archived reference repo (package still runs) |
| 10 | Supabase | Tables, SQL, config, branches | `SUPABASE_ACCESS_TOKEN` + `--project-ref` | ✅ active |
| 11 | Stripe | Customers, payments, products, invoices | restricted secret key | ✅ active |
| 12 | Notion | Read/write pages, databases, content | `NOTION_TOKEN` or OAuth remote | ✅ active |
| 13 | Linear | Issues, projects, comments | OAuth (hosted remote) | ✅ active |
| 14 | Slack | Search messages, take actions | OAuth (hosted remote) | ✅ active (official `…/server-slack` archived) |
| 15 | Sentry | Triage issues, stack traces, RCA | OAuth (hosted remote) | ✅ active (replaces archived official server) |
| 16 | Playwright | Drive a real browser | Node 18+ (downloads a browser) | ✅ active (replaces archived Puppeteer) |
| 17 | Brave Search | Web/news/image/video search | free `BRAVE_API_KEY` | ✅ active (replaces archived MCP-org package) |
| 18 | Exa Search | Neural web search + content retrieval | `EXA_API_KEY` | ✅ active |
| 19 | Vercel | Docs, projects/deployments, deploy logs | OAuth (hosted remote) | ✅ active |
| 20 | Cloudflare Docs | Search Cloudflare docs in natural language | none (public remote) | ✅ active |
| 21 | Cloudflare Observability | Debug Cloudflare app logs/analytics | Cloudflare OAuth (remote) | ✅ active |
| 22 | Google Drive | Search and read Drive files | Google OAuth client + one-time auth | 🗄️ archived official server (token expires hourly) |
| 23 | Gmail | Send/read/search/manage Gmail | Google OAuth client + Gmail API | 🧩 community (no official Gmail MCP) |
| 24 | Puppeteer (legacy) | Browser automation via Puppeteer | Node 18+ | 🗄️ archived — use Playwright (#16) |

The free `--check` will flag any of these in your config (archived → with the
live replacement, malformed → with the fix), and `--list` shows the full menu.
The thing the Pro pack adds is the **verified, ready-to-paste config** for each —
the part that's easy to get subtly wrong by hand.
