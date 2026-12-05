# Yet Another Utility Bot (`yaub`)

A modular, serverless Discord utility bot running on **Cloudflare Workers** (`yaub`) with **Effect v4**, **`effecord`**, and **Rust WASM**.

Its first feature module is **`/gist`** (engine codename **gistcord**) — collaborative, version-controlled gists that work seamlessly across:
- **Servers** where the bot is installed (including restricted channels and private threads).
- **Foreign servers** where only a user installed the app.
- **1-on-1 DMs & Group DMs**, where other participants can read, edit, diff, inspect, and revert without installing the bot.

All gist state, metadata, and commit history live inside a single gzip-compressed binary Discord message attachment (`history.gistcord`) with zero external database. Concurrency is serialized per gist message via a storage-free SQLite-eligible Durable Object (`GistLockDO`).

## Architecture

- **`crates/gistcord-core/`** — Pure, synchronous, zero-network Rust WASM engine (`edition = "2024"`), compiled to `wasm32-unknown-unknown` via `wasm-bindgen 0.2.130`:
  - Hand-written little-endian binary codec (`GCRD` v1 history with 32-commit keyframe checkpoints + `GDRF` v2 ephemeral drafts carrying optional encrypted webhook anchors).
  - Histogram line diffing (`imara-diff 0.2.0`) and reverse-delta blame engine.
  - Coarse-grained single-shot FFI (`[u32_le json_len][utf8_json][raw_binary]`).
- **`worker/src/`** — Modular TypeScript Cloudflare Worker powered by **Effect v4** and **`effecord`**:
  - Feature-agnostic core: `index.ts`, `registry.ts` (per-feature `CommandScope`), `router.ts`, `shared/{anchor,constants,gzip,cache,discord}.ts`.
  - Isolated `gist` feature: `commands/gist/{constants,domain,custom-id,surface,transport,wasm,payloads,lock,index}.ts` and `commands/gist/handlers/{context,create,edit,commit,log,tools,settings}.ts`.
  - Orthogonal `GistSurface` (`Guild` | `DirectMessage`) and `GistTransport` (`BotChannel` | `WebhookAnchor`) with strict `Guild-Install > User-Install` precedence and AES-256-GCM encrypted `@original` anchors.
  - Every `gist` component and modal `custom_id` is prefixed with `gist:`.

## Adding a New Feature Module

1. Create `worker/src/commands/<feature>/index.ts` exporting a `FeatureModule` with a unique `customIdPrefix` (e.g., `"poll:"`), explicit `scope` (`integrationTypes` and `contexts`), and `commands` array.
2. Add it to `FeatureRegistry.make([GistFeature, YourFeature])` in `worker/src/index.ts`.
3. Re-export any feature Durable Object class from `worker/src/index.ts` and register it in `worker/wrangler.jsonc`.
4. Run `bun run dev` or `bun run deploy` — both automatically register all global commands before starting Wrangler.

## Build, Test & Deploy

### Prerequisites
- Rust toolchain with `wasm32-unknown-unknown` target
- `wasm-bindgen-cli` **0.2.130**
- Bun (recommended) or Node.js >= 22.12 for `wrangler`

### Local Development

1. Copy `worker/.dev.vars.example` to `worker/.dev.vars` and fill in your secrets:
   ```bash
   cp worker/.dev.vars.example worker/.dev.vars
   # Generate a 32-byte hex key for ANCHOR_TOKEN_SECRET:
   openssl rand -hex 32
   ```
2. Build WASM, verify, and run locally (auto-registers commands globally from `.dev.vars` and starts Wrangler on port `8788`):
   ```bash
   bash scripts/build-wasm.sh
   cd worker
   bun install --ignore-scripts
   bun run dev
   ```
3. Expose port `8788` with a tunnel (e.g., `cloudflared tunnel --url http://localhost:8788`) and set it as the **Interactions Endpoint URL** in the Discord Developer Portal.

### Verification Commands

```bash
# Rust unit, property, and lint checks
cargo test --workspace
cargo clippy --workspace --all-targets -- -D warnings
cargo fmt --all -- --check

# Worker format, typecheck, type-aware lint, tests, and dry-run bundle
cd worker
bun run fmt:check
bun run typecheck
bun run lint
bun test
bun --bun ./node_modules/.bin/wrangler deploy --dry-run
```

### Cloudflare Workers Deployment (`yaub`)

1. In **Discord Developer Portal → Installation**, enable both **Guild Install** and **User Install**.
2. Push Worker secrets via Wrangler:
   ```bash
   cd worker
   bunx wrangler secret put DISCORD_PUBLIC_KEY
   bunx wrangler secret put DISCORD_BOT_TOKEN
   bunx wrangler secret put DISCORD_APPLICATION_ID
   bunx wrangler secret put ANCHOR_TOKEN_SECRET
   ```
3. Register global commands and deploy `yaub` (including the `GistLockDO` SQLite migration):
   ```bash
   cd worker
   bun run deploy
   ```
4. Set `https://yaub.<your-subdomain>.workers.dev` as the **Interactions Endpoint URL** in the Discord Developer Portal.
5. Monitor live invocations, errors, and per-request edge `cpuTime` in **Cloudflare Dashboard → Workers & Pages → `yaub` → Observability** (enabled via `observability.enabled` in `worker/wrangler.jsonc`).
