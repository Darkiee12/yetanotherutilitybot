# gistcord — Serverless Discord-Native Version-Controlled Gists

A modular, multi-feature Discord bot running on **Cloudflare Workers** with its first complete feature module: **`gist`** (engine codename **gistcord**).

All gist state, metadata, and commit history live inside a single gzip-compressed binary Discord message attachment (`history.gistcord`) with zero external database. Concurrency is serialized per gist message via a storage-free SQLite-eligible Durable Object (`GistLockDO`).

## Architecture

- **`crates/gistcord-core/`** — Pure, synchronous, zero-network Rust WASM engine (`edition = "2024"`), compiled to `wasm32-unknown-unknown` via `wasm-bindgen 0.2.130`:
  - Hand-written little-endian binary codec (`GCRD` v1 history with 32-commit keyframe checkpoints + `GDRF` v1 ephemeral drafts).
  - Histogram line diffing (`imara-diff 0.2.0`) and reverse-delta blame engine.
  - Coarse-grained single-shot FFI (`[u32_le json_len][utf8_json][raw_binary]`).
- **`worker/src/`** — Modular TypeScript Cloudflare Worker powered by **Effect v4** and **`effecord`** (`feature/initial-discord-api` pinned by exact commit SHA):
  - Feature-agnostic core: `index.ts`, `registry.ts`, `router.ts`, `shared/{constants,gzip,cache,discord}.ts`.
  - Isolated `gist` feature: `commands/gist/{constants,domain,custom-id,wasm,payloads,lock,index}.ts` and `commands/gist/handlers/{context,create,edit,commit,log,tools,settings}.ts`.
  - Every `gist` component and modal `custom_id` is prefixed with `gist:`.

## Adding a New Feature Module

1. Create `worker/src/commands/<feature>/index.ts` exporting a `FeatureModule` with a unique `customIdPrefix` (e.g., `"poll:"`) and `commands` array.
2. Add it to `FeatureRegistry.make([GistFeature, YourFeature])` in `worker/src/index.ts`.
3. Re-export any feature Durable Object class from `worker/src/index.ts` and register it in `worker/wrangler.jsonc`.
4. Run `bun run register` to sync all registered slash commands automatically.

## Build, Test & Deploy

### Prerequisites
- Rust toolchain with `wasm32-unknown-unknown` target
- `wasm-bindgen-cli` **0.2.130**
- Bun (or Node.js >= 22.12 for `wrangler`)

### Local Commands

```bash
# 1. Build WASM core
bash scripts/build-wasm.sh

# 2. Run Rust unit, property, and lint checks
cargo test --workspace
cargo clippy --workspace --all-targets -- -D warnings
cargo bench -p gistcord-core

# 3. Install Worker dependencies & verify TypeScript / tests
cd worker
bun install --ignore-scripts
bun run typecheck
bun run lint
bun test

# 4. Dry-run Cloudflare Worker bundle
npx wrangler deploy --dry-run
```

### Cloudflare Workers Deployment Checklist

1. Set secrets via Wrangler:
   ```bash
   cd worker
   npx wrangler secret put DISCORD_PUBLIC_KEY
   npx wrangler secret put DISCORD_BOT_TOKEN
   npx wrangler secret put DISCORD_APPLICATION_ID
   ```
2. Deploy the Worker and Durable Object SQLite migration:
   ```bash
   npx wrangler deploy
   ```
3. Set the deployed Worker URL as the **Interactions Endpoint URL** in the Discord Developer Portal.
4. Register slash commands globally (or pass `DISCORD_GUILD_ID` for instant guild testing):
   ```bash
   DISCORD_APPLICATION_ID=... DISCORD_BOT_TOKEN=... bun run scripts/register-commands.ts
   ```
5. Ensure the bot has **View Channel** and **Read Message History** permissions in target channels.
