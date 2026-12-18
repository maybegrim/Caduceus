## Summary & Why

Describe what changed and why it is needed.

## Visual Proof

For any UI change, attach before/after screenshots (or a short clip) in both Obsidian Dark and Daylight Light modes.

## Scope & Cleanliness

- [ ] Changes are frontend-only (`apps/desktop/`, `apps/tauri/`, `apps/shared/`, or `docs/`) — no Python backend changes and no Electron dependencies.
- [ ] No personal data, local paths, tokens, or secrets in code, tests, or screenshots.
- [ ] I personally reviewed every line of this diff and understand how it works.

## Verification Checklist

- [ ] `pnpm --dir apps/desktop exec tsc --noEmit -p tsconfig.json` passes with 0 errors.
- [ ] `pnpm --dir apps/desktop exec vitest run` passes, with a focused test added or updated for this change.
- [ ] `pnpm --dir apps/desktop exec vite build --outDir dist-webapp` succeeds cleanly.
- [ ] `cargo test` in `apps/tauri/` passes (if touching Tauri/Rust code).
- [ ] Manually verified live against a running Hermes gateway in both Obsidian Dark and Daylight Light modes with zero DevTools console errors.
