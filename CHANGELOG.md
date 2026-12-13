# Changelog

All notable changes to **YAUB (Yet Another Utility Bot)** are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.2.1] - 2026-12-14

### Changed
- Removed `nodejs_compat` compatibility flag from `worker/wrangler.jsonc` and dropped unused `node:zlib` ambient type shims to reduce Cloudflare Worker cold-start overhead.
- Switched `gistcord_core_bg.wasm` in `worker/src/features/gist/wasm.ts` from eager module-evaluation initialization to lazy one-time initialization on first WASM invocation so `/convert` cold starts skip WASM instantiation CPU.
- Updated `scripts/build-wasm.sh` to run `wasm-opt -Oz` on `gistcord_core_bg.wasm` when `wasm-opt` is available.

## [0.2.0] - 2026-12-10

### Changed
- Migrated the Cloudflare Worker runtime from bespoke `router.ts` and `registry.ts` to [Conducord](https://github.com/Darkiee12/conducord) (`Plugin.make`, `CommandGroup.make`, `Action.*`, `Conducord.make`, and `WorkerHandler.make`).
- Migrated `/convert` and `/gist` into typed Conducord plugins (`ConvertPlugin` and `GistPlugin`) with `YaubEnv` and `ConvertDeps` `Context.Service` dependencies.
- Replaced manual `gist:...` custom ID parsing with Conducord `c1:` typed custom ID codecs (`GistActionIds` and `GistActionCodecs`) and split `LogOpen` (`gist_log`) / `LogPage` (`gist_logp`).
- Adopted Conducord `InitialResponder` and dynamic `ackPolicy` resolution (`Immediate` vs `DeferUpdate` / `DeferEphemeral`) across `/gist` interactive flows while preserving hybrid Guild-Install > User-Install transport and `WebhookAnchor` AES-256-GCM encryption.
- Updated `worker/scripts/register-commands.ts` to read commands directly from `yaubApp.registry.toApplicationCommands()`.
- Upgraded `effecord` to `main` and added ambient `node:zlib` `ZstdDecompress` compatibility types for clean `tsc` checks under `@cloudflare/workers-types` + `bun-types`.

### Added
- GitHub Actions CI workflow (`.github/workflows/ci.yml`) running Rust (`cargo fmt`, `clippy`, `test`) and Worker (`typecheck`, `lint`, `fmt:check`, `test`, `wrangler deploy --dry-run`) checks.
- GitHub Actions production deploy & auto-release workflow (`.github/workflows/deploy.yml`) on `main` (command registration, Cloudflare Workers deployment via Wrangler, and automatic version tagging + GitHub Release from `CHANGELOG.md`).
- GitHub Actions tag release workflow (`.github/workflows/release.yml`) for manual `v*` tag releases.

### Removed
- Removed legacy `worker/src/router.ts` and `worker/src/registry.ts` in favor of Conducord's `InteractionDispatcher` and `PluginRegistry`.

## [0.1.0] - 2026-12-08

### Added
- Initial Cloudflare Workers + Effect v4 + Effecord release with `/convert` (units, currencies, bases, timezones, colors, complex numbers) and `/gist` (Rust WASM `gistcord-core`, `GistLockDO`, Flow A/B staging, Policy/Spoiler/Fork, and hybrid Guild + User-Install `WebhookAnchor` support).
