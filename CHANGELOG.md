# Changelog

All notable changes to **YAUB (Yet Another Utility Bot)** are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.2.2] - 2026-12-15

### Added
- Added `/convert expression` subcommand with live answer-first autocomplete and a `CONVERT_EXPRESSION_ENABLED=false` kill switch for natural expressions and compound measurements (`5'10" -> cm`, `178 cm -> ft in`, `10 ft - 6 in -> ft`, `2h 30m -> min`, `8 lb 4 oz -> kg`, `$100 -> VND`).
- Added declarative `DisplayPolicy` (`ValueFormat` and `RateLineFormat`) supporting ISO 4217 minor-unit currency formatting, `AutoInvertSubUnit` rate flipping (`< 0.1`), temperature/fuel formula lines, and signed `MixedRadix` compound targets (`ft in`, `lb oz`, `st lb`, `h m s`) with carry-over clamping.
- Added US Customary defaults (`gal`, `pt`, `qt`, `fl oz`, `mpg`, `ton`) with side-aware UK Imperial alternates (`pt_uk`, `qt_uk`) in a muted `-#` footer, plus isolate-scoped in-memory FX rate caching for zero-network-I/O autocomplete previews.

### Changed
- Renamed `/convert index` to `/convert unit` while keeping `/convert index` as a temporary compatibility route for cached Discord clients, and updated `/convert help` accordingly.
- Fixed `Units` lowercase token lookup precedence so bare `gal` resolves to `gal_us` rather than `gal_acc`.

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
