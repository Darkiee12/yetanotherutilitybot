# AGENTS.md — Yet Another Utility Bot

Multi-feature Discord utility bot on Cloudflare Workers (TypeScript + Effect v4 + `conducord` / `effecord`) with optional Rust WASM cores.

## Commands

Run from repo root unless noted:

- Worker typecheck: `bun --cwd worker run typecheck`
- Worker lint: `bun --cwd worker run lint`
- Worker tests: `bun --cwd worker run test`
- Deploy dry-run: `bun --cwd worker exec wrangler deploy --dry-run`
- Build WASM: `./scripts/build-wasm.sh`
- Rust checks: `cargo test && cargo clippy --all-targets -- -D warnings`

## Authoritative Context & Progressive Disclosure

- Follow `worker/src/features/gist/` as the canonical feature module layout.
- Check `worker/node_modules/effect` and installed `effecord` exports before writing any helper, schema, or Discord constant. Never assume Effect v3 APIs or duplicate upstream types.
- Load matching project skills under `.agents/skills/` before deep work on Effect v4 patterns, Rust WASM cores, or adding a new feature.
- Mechanical style rules (zero comments, strict types, no nullish comparisons, panic-free Rust) are enforced by `oxlint`, `tsconfig.json`, and `clippy`—fix violations at the source rather than disabling rules.

## Architecture Invariants (Hard Rules)

- **Strict feature isolation & file-based routing:** `worker/src/shared/` must never import from `worker/src/features/*`. Add Discord routes under `worker/src/routes/bot/commands/<feature>/` (`_group.ts` + subcommands) and `worker/src/routes/bot/actions/<feature>/`, keep pure backend/domain logic in `worker/src/features/`, put Discord UI rendering (`conducord/ui` JSX & embeds) in `worker/src/components/`, put shared Effect services in `worker/src/services/`, regenerate `worker/src/conducord.*.gen.ts` via `bun --cwd worker run generate` (or `bun --cwd worker run dev`), and re-export any Durable Object class from `worker/src/index.ts`.
- **Hybrid auth precedence & secrets:** Always derive `Surface` and `Transport` fresh per interaction with strict `Guild-Install > User-Install` precedence (`context === Guild` AND `"0"` in `authorizingIntegrationOwners`, guarding against `BOT_DM` `"0": "0"`). Encrypt `WebhookAnchor` interaction tokens with Web Crypto AES-256-GCM via `ANCHOR_TOKEN_SECRET` and AAD `${originMsgId}:${authorId}`.
- **Custom ID namespacing:** Encode every component/modal `custom_id` with Conducord `encodeCustomId` (`c1:` codec) using unique `<feature>_<action>` IDs that fit within Discord's 100-char limit.
- **Cloudflare runtime traps:**
  - Load `.wasm` statically as a precompiled `WebAssembly.Module` via `initSync({ module })`; never instantiate from fetched bytes.
  - Durable Object input gates do not lock across `await fetch()`. Wrap any DO critical section spanning Discord REST calls in an explicit in-memory FIFO promise queue.
  - `caches.default` is a silent no-op on `*.workers.dev`; key immutable assets by synthetic URLs and tolerate cache misses.
- **Discord safety:** Pass `allowed_mentions: { parse: [] }` whenever rendering user text. Modals cannot be deferred (< 3s response).
- **WASM FFI:** Keep to one coarse `Uint8Array` + JSON call per request; keep gzip in Workers' Web `CompressionStream`. Never hand-edit generated `pkg/` files.

## Reviewability & Execution Discipline

- **Design for human review:** Keep modules small and namespace-first (`Module.action(...)` over verbose flat functions). Parse untrusted inputs once into domain types at boundaries; do not re-validate downstream. Put magic numbers, flags, and limits in `constants.ts` / `constants.rs`.
- **Surgical changes:** Touch only files required by the task. Preserve existing public interfaces and report unrelated bugs instead of refactoring opportunistically.
- **Verify and push back:** Inspect code and run checks before proposing fixes. If a user suggestion conflicts with root cause, Discord API limits, or Effect v4 / Workers constraints, state the conflict directly before implementing.
- **Definition of done:** All relevant checks above pass cleanly with zero skipped tests, no disabled lints, and a concise report of files changed, commands run, and remaining risks.