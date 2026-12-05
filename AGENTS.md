# AGENTS.md — Yet Another Utility Bot

Modular, multi-feature Discord utility bot running on Cloudflare Workers (TypeScript + Effect v4 + `effecord`), with optional Rust WASM crates under `crates/`.

## Commands

Run from repo root unless noted:

- Install deps: `bun install` (inside `worker/`)
- Typecheck: `bun run typecheck` (inside `worker/`)
- Lint: `bun run lint` (inside `worker/`)
- Worker tests: `bun run test` (inside `worker/`)
- Deploy dry-run: `bunx wrangler deploy --dry-run` (inside `worker/`)
- Build WASM: `./scripts/build-wasm.sh`
- Rust checks: `cargo test && cargo clippy --all-targets -- -D warnings`

## Architecture & Boundaries

- `worker/src/commands/<feature>/` — self-contained feature modules (command definition, handlers, payloads, `constants.ts`, optional Durable Object / WASM bridge). Follow `worker/src/commands/gist/` as the canonical layout.
- `worker/src/registry.ts` — central feature registry consumed by both `router.ts` and `scripts/register-commands.ts`.
- `worker/src/router.ts` & `worker/src/shared/` — strictly feature-agnostic. Never import from `commands/*` inside `shared/` or `router.ts`.
- `worker/src/index.ts` — Worker `fetch` entrypoint and re-exports for any feature Durable Object classes required by Wrangler.
- `crates/<feature>-core/` — pure synchronous Rust crates compiled to `wasm32-unknown-unknown`. Do not hand-edit generated `pkg/` artifacts; rebuild with `./scripts/build-wasm.sh`.

## Conventions

- **Zero comments:** No `//`, `/* */`, `///`, or `/** */` comments in `.ts` or `.rs` files.
- **Verify Effect v4 & `effecord` first:** Inspect `worker/node_modules/effect` and the installed `effecord` package before creating helpers, types, or Discord constants. Never assume Effect v3 APIs or duplicate upstream exports.
- **Type-driven TS (Effect as Rust):**
  - Parse untrusted inputs once at boundaries into branded/tagged types (`Schema.Brand`, `Schema.TaggedStruct`, `Data.TaggedEnum`, `Data.TaggedClass`, `Schema.TaggedError`). Do not re-validate parsed domain types downstream.
  - Use `Schema.Literals` / `Data.TaggedEnum` + `Match.exhaustive` instead of raw literal unions (`type X = "A" | "B"`).
  - Never write `=== undefined`, `!== undefined`, `=== null`, `!== null`, or `== null` in `worker/src/`. Use Effect `Option`, `Array`, and `Record` APIs.
  - No `any`, `@ts-ignore`, or unsafe casts.
- **Namespace-first APIs:** Export cohesive module namespaces (`CustomId.parse(...)`, `Gzip.inflateBounded(...)`) rather than flat verbose function names (`parseGistCustomId(...)`).
- **No magic literals:** Centralize protocol flags, bitmasks, limits, and prefixes in `worker/src/shared/constants.ts`, `worker/src/commands/<feature>/constants.ts`, or `crates/<feature>-core/src/constants.rs`.
- **Cloudflare & Discord runtime rules:**
  - Every component/modal `custom_id` must be prefixed with `<feature>:` (`<= 100` chars).
  - Load `.wasm` statically as a precompiled `WebAssembly.Module` via `initSync({ module })`.
  - Wrap Durable Object critical sections that span `await fetch()` in an explicit in-memory FIFO promise queue.
  - Pass `allowed_mentions: { parse: [] }` on messages containing user-supplied text.
- **Rust crates:** One coarse `Uint8Array` + JSON FFI crossing per request (no `serde-wasm-bindgen`). Offload gzip to Workers' Web `CompressionStream`. Enforce `#![deny(clippy::unwrap_used, clippy::expect_used, clippy::panic)]` outside tests.

## Adding a New Feature

1. Create `worker/src/commands/<feature>/` with a `<feature>:` `custom_id` prefix.
2. Register the module in `worker/src/registry.ts`.
3. If adding a Durable Object or WASM crate, re-export the DO from `worker/src/index.ts`, add bindings to `worker/wrangler.jsonc`, and add the crate to root `Cargo.toml`.

## Before Finishing

Run `cargo test`, `cargo clippy --all-targets -- -D warnings` (if Rust changed), `bun run typecheck`, `bun run lint`, `bun run test`, and `bunx wrangler deploy --dry-run`. Do not ship with comments or failing checks.