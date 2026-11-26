# ATLAS — Windows Local Deployment & Startup Guide

This guide covers running **ATLAS v0.2.1** natively on **Windows 10 / Windows 11** outside the AI Studio development sandbox.

---

## 1. Prerequisites

- **Node.js**: Version **20.x LTS or 22.x LTS** (required for native `fetch`, Web Streams, and `better-sqlite3`).
- **Build tools (if compiling native SQLite addons on Windows)**: If `npm install` cannot download a prebuilt `better-sqlite3` binary for your Node version, install the **Desktop development with C++** workload (Visual Studio Build Tools) + Python 3.
- **Optional Local AI Runtimes**:
  - **Ollama**: Download from [ollama.com](https://ollama.com) for local models (`http://127.0.0.1:11434/v1`).
  - **LM Studio**: Optional local OpenAI-compatible runtime (`http://127.0.0.1:1234/v1`).

---

## 2. Initial Setup (PowerShell)

1. Open **PowerShell** in the project root folder (for example `C:\Projects\atlas`):

```powershell
npm install
```

2. Create your local environment file from `.env.example`:

```powershell
Copy-Item .env.example .env
```

3. Edit `.env` in Notepad or VS Code:

```dotenv
PORT="3000"
NODE_ENV="production"
ATLAS_DB_PATH="./data/atlas.db"
GEMINI_API_KEY="your-gemini-api-key-if-using-env"
ATLAS_VAULT_SECRET=""
APP_URL="http://localhost:3000"
```

- Leave `ATLAS_VAULT_SECRET=""` blank if you want to generate it automatically using the **First-Run Vault Activation** UI, or generate one manually in PowerShell with Node.js:

```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
```

> **CRITICAL VAULT WARNING**: `ATLAS_VAULT_SECRET` is used to derive the AES-256-GCM encryption key for all API keys stored in SQLite (`provider_keys`). Losing or changing `ATLAS_VAULT_SECRET` makes previously encrypted API keys in `data\atlas.db` permanently unrecoverable. Always store a backup of `.env` or your `ATLAS_VAULT_SECRET` in a password manager.

---

## 3. Build & Start in Production Mode

1. Verify TypeScript types and build the React frontend bundle into `dist\`:

```powershell
npm run lint
npm run build
```

2. Start the production Express server:

```powershell
$env:NODE_ENV = "production"
npm start
```

Or using Command Prompt (`cmd.exe`):

```cmd
set NODE_ENV=production
npm start
```

3. Open your browser to:

```text
http://localhost:3000
```

4. **Development Mode** (Vite middleware + live API backend):

```powershell
npm run dev
```

---

## 4. First-Run Vault Activation & Provider Verification

1. Navigate to **Providers & Key Vault** in the left sidebar.
2. Click **Activate Vault** (only shown when `ATLAS_VAULT_SECRET` is unset).
   - ATLAS generates a 256-bit secret with Node `crypto.randomBytes(32)`, writes `ATLAS_VAULT_SECRET` to `.env` (without overwriting any existing non-empty secret), and displays it **once** for backup.
   - Click **Copy Secret**, back it up securely, and click **Done (Hide Secret)**.
3. Click **Verify Encryption** to run an AES-256-GCM round-trip and confirm any stored vault keys decrypt cleanly.
4. Click **Verify Priority Providers** (or **Verify** on individual cards) to run real authenticated requests across:
   - Google Gemini, OpenRouter, Groq, Cerebras, NVIDIA NIM, Cloudflare Workers AI, Ollama, and OmegaTech.
   - Providers without credentials display **Configure** instead of **Operational**.

---

## 5. Local Ollama Setup on Windows

1. Start the Ollama server:

```powershell
ollama serve
```

2. Pull at least one model (for example `llama3.2` or `qwen2.5-coder:7b`):

```powershell
ollama pull llama3.2
```

3. In ATLAS **Providers & Key Vault**, open **Ollama (Local)** and click **Sync Models** followed by **Verify**.
   - Default local endpoint: `http://127.0.0.1:11434/v1`

---

## 6. Persistent Storage Paths on Windows

| Artifact | Default Windows Path | Purpose |
|---|---|---|
| Environment Secrets | `.env` | Server-side `PORT`, `GEMINI_API_KEY`, `ATLAS_VAULT_SECRET` |
| SQLite Database | `data\atlas.db` (plus `-wal`, `-shm`) | Conversations, tasks, projects, memories, encrypted keys |
| Confined Workspace | `workspace\` | Sandbox directory for `list_workspace_files`, `read_workspace_file`, `create_workspace_note`, `save_workspace_image` |
| Built Frontend | `dist\` | Static production bundle served by `server.ts` when `NODE_ENV=production` |

To customize the database location on Windows (for example, storing data on a dedicated drive), set:

```dotenv
ATLAS_DB_PATH="D:\AtlasData\atlas.db"
```

---

## 7. Troubleshooting

- **Port already in use (`EADDRINUSE`)**: Change `PORT="3100"` in `.env` and restart `npm start`.
- **Vault decryption mismatch after restart**: Ensure `.env` still contains the exact `ATLAS_VAULT_SECRET` used when the keys were encrypted.
- **`dist/` missing in production**: Run `npm run build` before `npm start`.
- **SQLite backup**: Stop ATLAS cleanly (`Ctrl+C`) or copy `data\atlas.db`, `data\atlas.db-wal`, and `data\atlas.db-shm` together while stopped.
