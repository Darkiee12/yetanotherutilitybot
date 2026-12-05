# Upstream provenance

- Source repository: https://github.com/dmmulroy/anti-slop
- Source commit: 63dbb09f73438e550a6991dc6d778f979ffbf183 (from `worker/skills-lock.json`, `install-anti-slop` skill, `sourceType: github`, `skillPath: skills/install-anti-slop/SKILL.md`)
- Vendored from: bundled assets at `.agents/skills/install-anti-slop/assets/anti-slop` in this repository, copied verbatim with `scripts/install.mjs` (no `--force`, fresh destination)
- Installed plugin paths:
  - `tools/oxlint/anti-slop/index.ts` (generic `anti-slop` plugin)
  - `tools/oxlint/anti-slop/effect/index.ts` (opt-in `anti-slop-effect` plugin)
  - `tools/oxlint/anti-slop/vendor/eslint-stylistic/` (vendored readability rule; `LICENSE` and `UPSTREAM.md` preserved)
- Skill copy: `worker/.agents/skills/install-anti-slop` (same source repository and commit as above)
- Intentional deviations: none; plugin sources are unmodified. Registered rules and ignores live in `worker/oxlint.config.ts`.
