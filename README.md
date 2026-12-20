<p align="center">
  <img src="docs/assets/caduceus-icon.png" alt="Caduceus" width="112" height="112" />
</p>

<h1 align="center">Caduceus</h1>

<p align="center">
  A fast, native, bots-first desktop frontend for <a href="https://github.com/NousResearch/hermes-agent">Hermes Agent</a> — built with Tauri v2, <a href="https://github.com/AdityaKodez/winkfold">Winkfold</a>, and <a href="https://github.com/meowsora/bloub">Bloub</a> avatars.
</p>

<p align="center">
  <a href="https://github.com/maybegrim/Caduceus/releases">Releases</a> ·
  <a href="#visual-tour">Visual Tour</a> ·
  <a href="#key-features">Key Features</a> ·
  <a href="#installation--prerequisites">Installation</a> ·
  <a href="#development--build-from-source">Build from Source</a> ·
  <a href="#want-to-contribute-a-feature">Contribute</a>
</p>

---

## What Caduceus Is (and Isn't)

Caduceus is a **standalone, frontend-only** desktop interface for Hermes Agent.

- **Same Hermes Agent backend:** Your existing profiles, skills, tools, memory, cron routines, MCP servers, and multi-bot group rooms work out of the box with zero migration.
- **No Electron, no bundled backend:** Caduceus ships **zero** Hermes backend binaries and **zero** Electron runtime. It attaches directly to your installed local Hermes Agent (`hermes gateway ensure --json`) through a lightweight native Rust Tauri v2 shell (~10 MB).
- **Backend-only updates:** Checking for updates inside Caduceus checks and updates your Hermes Agent backend only — never overriding or colliding with your frontend install.

---

## Visual Tour

### Bots-First Workspace — Obsidian Dark & Daylight Light

<p align="center">
  <img src="docs/screenshots/hero-dark.png" alt="Caduceus Obsidian Dark workspace" width="100%" />
</p>
<p align="center"><em>Obsidian Dark workspace with Pinned Bots, collapsible bot folders, curved SVG Bézier thread trees, multi-bot group collages, and bot-tinted message bubbles.</em></p>

<p align="center">
  <img src="docs/screenshots/hero-light.png" alt="Caduceus Daylight Light workspace" width="100%" />
</p>
<p align="center"><em>Daylight Light mode tuned for crisp contrast across sidebar, stage, and composer.</em></p>

### Customize Caduceus — Live Split-View Intro Studio

<p align="center">
  <img src="docs/screenshots/customize-wizard.png" alt="Customize Caduceus split-view intro wizard" width="100%" />
</p>
<p align="center"><em>First-run and on-demand customization studio with live preview for themes, backgrounds, Hermes Classic Artworks, transparency, avatars, typography, and chat behavior.</em></p>

### Winkfold & Bloub Bot Avatars & Translucent Artwork Stage

<p align="center">
  <img src="docs/screenshots/bot-picker.png" alt="Winkfold and Bloub avatar and accent picker" width="100%" />
</p>
<p align="center"><em>Customize any bot's avatar across 163 animated Winkfold avatars (8 packs), Bloub flat morphing SVG shapes, and Plush textured characters with customizable expressions, pointer tracking, 24 curated color swatches, and a custom color wheel &amp; hex input.</em></p>

<p align="center">
  <img src="docs/screenshots/new-chat-artwork.png" alt="New Chat hero over translucent Hermes artwork" width="100%" />
</p>
<p align="center"><em>Always-animated New Chat bot hero centered over translucent Hermes Classic Artworks with frosted composer backing.</em></p>

### Focused Settings & Backend-Only Updates

<p align="center">
  <img src="docs/screenshots/settings-appearance.png" alt="Caduceus Settings Appearance" width="100%" />
</p>
<p align="center"><em>Streamlined Appearance settings — zero legacy Electron or dead shell toggles.</em></p>

<p align="center">
  <img src="docs/screenshots/settings-updates.png" alt="Hermes Backend Updates" width="100%" />
</p>
<p align="center"><em>Dedicated Hermes Backend Updates view for checking status, switching channels, and running backend updates directly.</em></p>

---

## Key Features

- **Bots-First Sidebar & Thread Trees:** Pin your primary bots to the top bar, organize the rest into collapsible folders, and navigate conversations along seamless SVG Bézier branching thread spines.
- **163 Animated Winkfold Avatars & Bloub Styles:** 8 Winkfold artwork packs (`Doodles`, `Blocks`, `Profiles`, `Bloom`, `Stamps`, `Pixels`, `Blots`, `Bauhaus`) with `Squircle | Circle | Square` silhouettes, plus **Bloub** (`Bloub` flat morphing SVG shapes and `Plush` textured characters with customizable expressions, pointer tracking, and live activity animations), 24 curated color swatches, custom color wheel & hex input, and automatic 2×2 group room collages.
- **Customize Caduceus Studio:** Single-screen split-view wizard on first launch (and anytime from **Settings → Appearance**) where every tweak previews live on an interactive mini workspace.
- **Classic Hermes Artworks & Custom Wallpapers:** Choose from `Pure`, `Dot Grid`, `Bot Glow`, `Atmosphere`, all 10 bundled Hermes Classic Artworks, or upload your own wallpaper with live **Chat Window Transparency** and **Background Blur** controls.
- **Obsidian Dark & Daylight Light:** Purpose-built dark and light themes with adjustable UI scale, chat text size, reading width, spacing density, and user bubble transparency.
- **Native Rust Tauri v2 Shell:** Frameless native desktop window (~10 MB) speaking directly to Hermes Agent's local control socket on Windows (named pipe), macOS, and Linux (Unix domain socket).
- **Hermes Backend-Only Updates:** Inspect and update your Hermes Agent backend directly from **Settings → About & Updates** without desktop self-updater interference.

---

## Installation & Prerequisites

1. **Install Hermes Agent** first and verify `hermes` is available on your `PATH`:
   - Follow the [Hermes Agent installation guide](https://github.com/NousResearch/hermes-agent).
2. **Download Caduceus** for your platform from [GitHub Releases](https://github.com/maybegrim/Caduceus/releases):
   - **Windows:** `x64-setup.exe` (64-bit) or `arm64-setup.exe` (Windows on ARM)
   - **macOS:** `.dmg` (Apple Silicon `aarch64` or Intel `x86_64`)
   - **Linux:** `.AppImage` or `.deb`
3. **Launch Caduceus:** On startup, Caduceus automatically connects to your local Hermes Agent gateway and opens the **Customize Caduceus** studio on first run.

---

## Development & Build from Source

### Prerequisites

- Node.js `>= 20`
- pnpm `>= 10`
- Rust toolchain (`rustup` / `cargo`)
- On Linux: `libwebkit2gtk-4.1-dev`, `libappindicator3-dev`, `librsvg2-dev`, `patchelf`

### Commands

```bash
pnpm install
```

Run in development mode (Windows PowerShell):

```powershell
.\scripts\caduceus-dev.ps1
```

Build the web frontend and native Tauri bundle:

```powershell
.\scripts\caduceus-build.ps1
```

Or run individual workspace scripts:

```bash
pnpm run typecheck
pnpm run test
pnpm run build:web
pnpm run build:tauri
```

---

## Want to Contribute a Feature?

Pull requests for bug fixes, polish, and new frontend features are welcome.

### Scope Rules

- **Frontend-only:** Keep all changes inside `apps/desktop/`, `apps/tauri/`, `apps/shared/`, or `docs/`.
- **Do not touch Hermes's Python backend** and **do not re-introduce Electron** dependencies or scripts.
- **No personal data or secrets:** Never commit local user paths, tokens, keys, or personal bot/session fixtures. Use generic synthetic data in tests and screenshots.

### Review & Ownership

Before opening a pull request, make sure **you** stay accountable for the result:

- Personally review every line of your diff and make sure you understand how it works.
- Run the app live against a real Hermes gateway and exercise every changed path yourself.
- Complete every check below before opening your PR — unverified or untested PRs will be closed.

### Required Pre-PR Checks

Run all checks from the repository root:

```bash
pnpm --dir apps/desktop exec tsc --noEmit -p tsconfig.json
pnpm --dir apps/desktop exec vitest run
pnpm --dir apps/desktop exec vite build --outDir dist-webapp
```

Add or update a focused unit test covering the new behavior or bug fix. If you touch `apps/tauri/`, also run:

```bash
cargo test
```

inside `apps/tauri/`.

**Live manual verification:**

- Launch Caduceus (`.\scripts\caduceus-dev.ps1` or your built binary) against a running Hermes gateway.
- Test your change in both **Obsidian Dark** and **Daylight Light** modes.
- Open DevTools and confirm zero runtime or React console errors.
- Capture before/after screenshots (or a short clip) for any UI change.

### PR Format

GitHub automatically pre-fills `.github/PULL_REQUEST_TEMPLATE.md` when you open a PR. Include:

- **Summary & Why:** What changed and the problem it solves.
- **Visual Proof:** Before/after screenshots in Obsidian Dark and Daylight Light for UI changes.
- **Scope & Cleanliness:** Confirm frontend-only scope, no personal data/secrets, and no dead code.
- **Verification Checklist:** Exact test/build commands run and live manual verification results.

---

## Credits & License

- **[Hermes Agent](https://github.com/NousResearch/hermes-agent)** by Nous Research (MIT License) — upstream desktop web frontend foundation, gateway protocol, and bundled classic artwork assets.
- **[Winkfold](https://github.com/AdityaKodez/winkfold)** by AdityaKodez (MIT License) — animated SVG avatar packs and palettes.
- **[Bloub](https://github.com/meowsora/bloub)** by MeowSora, adapting Bloub v0.7.0 by Jérémy Perret (MIT License) — animated flat SVG and textured plush avatar styles.
- Portions of the bots-first UI design were inspired by **[OpenMausBot](https://github.com/milind-soni/OpenMausBot)** (visual inspiration only; no code was copied directly).

Licensed under the [MIT License](LICENSE). See [NOTICE](NOTICE) for third-party attribution.
