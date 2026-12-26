<p align="center">
  <a href="assets/listing/cover.png"><img src="assets/listing/cover.png" width="828" alt="Orcade’s handheld icon and wordmark beside the Night Shift racing demo and game library in the sidebar"></a>
</p>

<h1 align="center">Orcade</h1>

<p align="center">
  <b>An <a href="https://github.com/stablyai/orca">Orca</a>-nized frontend for retro game emulators.<br>
  Play NES, GB, GBC, GBA, SNES, and NDS, right beside your agents — in the sidebar or an editor tab.</b>
</p>

<p align="center">
  <a href="https://github.com/humanbydefinition/orcade/releases/latest"><img alt="Latest release version" src="https://img.shields.io/github/v/release/humanbydefinition/orcade?style=flat-square"></a>
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/github/license/humanbydefinition/orcade?style=flat-square"></a>
  <a href="https://github.com/stablyai/orca"><img alt="Requires Orca 1.4.291 or later" src="https://img.shields.io/badge/Orca-1.4.291%2B-3b82f6?style=flat-square"></a>
  <img alt="Desktop app only" src="https://img.shields.io/badge/Orca%20Desktop-only-6e7781?style=flat-square">
</p>

> Orcade is a free, non-commercial, unofficial plugin for playing and developing retro games in Orca. [Set up an emulator core](docs/emulator-cores.md) before playing. Use ROMs you’ve legally obtained, or open your own builds to test them as you work.

## See Orcade in action

https://github.com/user-attachments/assets/e7879866-8cbd-4896-88c2-27373e878282

## Features

- **Play in Orca.** Run NES, GB, GBC, GBA, SNES, and NDS games in the sidebar or an editor tab.
- **Import your ROMs.** Add files, folders, or ZIP archives. Identical ROMs share one library entry across locations.
- **Organize your library.** Search, rename, and favorite games, or rescan source folders. Use **Continue** to reopen recent games.
- **Track playtime.** See active playtime across the sidebar and editor, and sort your library by **Most played**.
- **Keep your progress.** Both views share in-game saves, an auto-save, and eight manual save slots per ROM.
- **Transfer saves and states.** Export and import portable in-game battery saves (`.sav`, `.srm`) across cores and handhelds, or transfer compatible emulator save states (`.state`, `.ss`).
- **Customize controls and speed.** Remap keys and gamepad buttons. Play at 1×, 2×, or 4× speed.
- **Change the display.** Apply live LCD, dot-matrix, and CRT filters. Orcade remembers your choice for each system. Display filters require WebGL2.
- **Capture gameplay.** Save PNGs to a folder you choose, with the active display filter applied.
- **Pause for agents.** Pause from Orca’s status bar or automatically when an agent needs you. Enable auto-resume in **Settings**.
- **Manage game versions.** Import No-Intro catalogs for names, regions, and revisions. Use **One version per game** to prioritize your preferred region.

## Install

You need Orca Desktop 1.4.291 or later.

1. Click **Open in Orca** on the [Orcade plugin page](https://orca.dev/plugins/humanbydefinition/orcade). Click **Install**, review the requested access, and enable Orcade.
2. Open **Settings → Emulator cores → Manage** in Orcade and import the core for your system. You can download mGBA from its upstream publisher. Build Snes9x, melonDS, and FCEUmm locally. [Emulator core setup](docs/emulator-cores.md)
3. Open **Orcade** in the right sidebar, add a ROM, and click **Play**. You can also open a ROM from the workspace file tree.

To install from Git, open **Orca Settings → Plugins → Add plugin → From a Git URL…** and enter `https://github.com/humanbydefinition/orcade.git#main`. Click **Continue**, then **Install**.

## Documentation

See the [Orcade documentation](docs/) for core setup, library management, controls, and save compatibility.

## Contributing

- Start with the [contribution guide](CONTRIBUTING.md) to report bugs or propose changes.
- Read the [Code of Conduct](CODE_OF_CONDUCT.md) before participating.
- Follow the [security policy](SECURITY.md) to report a vulnerability privately.

## License and acknowledgements

Orcade’s own code is licensed under the [MIT License](LICENSE), except where noted.

- **Emulation**
  - mGBA and Snes9x via WASM Gaming, melonDS via DS Anywhere with DraStic FreeBIOS, and FCEUmm via a local libretro build.
- **Display and save tools**
  - libretro’s shader contributors and fzstd.
- **Icons**
  - Lucide, Feather, and Simple Icons.

See [Third-party notices](THIRD_PARTY_NOTICES.md) for license terms, individual credits, and source links.

## Legal

[Impressum (Deutsch)](https://legal.textmode.art/projects/orcade/de/imprint) · [Imprint (English)](https://legal.textmode.art/projects/orcade/en/imprint)

[Datenschutzerklärung (Deutsch)](https://legal.textmode.art/projects/orcade/de/privacy) · [Privacy Policy (English)](https://legal.textmode.art/projects/orcade/en/privacy)

Orcade is not affiliated with or endorsed by Nintendo, RetroArch/libretro, mGBA, Snes9x, melonDS, FCEUmm, or Orca's publisher.
