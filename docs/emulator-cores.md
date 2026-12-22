# Emulator cores

Install a core once per Orca profile for each system you play. The sidebar, launcher, and ROM editor share installed cores. Orcade keeps core files on your device.

| Systems | Core | How to get it |
| --- | --- | --- |
| Game Boy, Game Boy Color, and Game Boy Advance | mGBA | [Download mGBA from npm](#download-mgba) |
| SNES | Snes9x | [Build the firmware-stripped core](#build-the-snes9x-core) |
| Nintendo DS | melonDS | [Build the pinned core](#build-the-melonds-core) |
| NES and Famicom (cartridges) | FCEUmm | [Build the pinned core](#build-the-fceumm-core) |

## Import a core

1. Open **Settings → Emulator cores → Manage** in Orcade. From the sidebar library, **⋯ → Cores…** shows the installed count and opens the same dialog.
2. Select your core, click **Import**, and choose the WASM file.
3. Click **Play** again to start your game.

To have a coding agent prepare Snes9x, melonDS, or FCEUmm, click **Copy prompt** in the core dialog or use the prompt under the matching build instructions below. For a manual build, run `git clone https://github.com/humanbydefinition/orcade.git` if you need an Orcade checkout.

Replacing or removing a core keeps your library, saves, states, and play history. A running game keeps its current core until you stop it.

## Download mGBA

Download and extract the [upstream mGBA WASM package](https://registry.npmjs.org/@wasm-gaming/mgba-wasm/-/mgba-wasm-0.3.1.tgz). Import `package/dist/mgba/mgba.wasm`.

## Prepare to build a core

Run the build on macOS, Linux, or in Windows Subsystem for Linux (WSL).
If you use WSL, run the build commands in its Linux shell, then import the
resulting WASM in Orca Desktop on Windows.

Install Git and the Node.js version in [`.nvmrc`](../.nvmrc). Clone the
[Emscripten SDK](https://github.com/emscripten-core/emsdk) and use its absolute
path in the commands below. Each core uses a specific SDK version.

## Build the Snes9x core

You also need Bash, curl, and tar. Run these commands from the Orcade checkout.

```sh
/path/to/emsdk/emsdk install 7.0.0
/path/to/emsdk/emsdk activate 7.0.0
source /path/to/emsdk/emsdk_env.sh
node scripts/vendor/snes9x/build.mjs
```

Import `.orca/core-builds/snes9x/snes9x.wasm`.

Games that require DSP1, DSP3, or ST010 chip data are unsupported. Examples include *Super Mario Kart* and *Pilotwings*.

<details>
<summary>Build with a coding agent</summary>

```text
Prepare the firmware-stripped Snes9x core. Reuse an Orcade checkout or clone
https://github.com/humanbydefinition/orcade if needed.
Run the build on macOS, Linux, or in WSL on Windows.

1. Check .orca/core-builds/snes9x/snes9x.wasm. Reuse it if its SHA-256 is
   ce3d7abf7f56a53c0d85477df7456b1d92470da711d733d8e3660499d3616980.
2. If a build is needed, use the Node.js version in .nvmrc, Emscripten 7.0.0,
   Bash, curl, and tar. Reuse an existing SDK if available. Activate Emscripten
   and source emsdk_env.sh in the build shell. From the Orcade root, run:

   node scripts/vendor/snes9x/build.mjs

3. Give me the absolute path to the verified WASM or explain what blocked the
   build. Leave tracked files and the Orca profile untouched. I’ll import it
   through Settings → Emulator cores → Manage → Snes9x → Import.
```

</details>

## Build the melonDS core

You also need CMake, a CMake build tool such as Make, and tar. Run these commands from the Orcade checkout.

```sh
git clone https://github.com/brxxn/ds-anywhere.git /path/to/ds-anywhere
git -C /path/to/ds-anywhere checkout 53c7c6cb362560a9e362ae754a162f638fa3cd64
/path/to/emsdk/emsdk install 4.0.10
/path/to/emsdk/emsdk activate 4.0.10
source /path/to/emsdk/emsdk_env.sh
node scripts/vendor/melonds/build.mjs /path/to/ds-anywhere
```

Import `.orca/core-builds/melonds/melonds.wasm`.

<details>
<summary>Build with a coding agent</summary>

```text
Prepare the melonDS core. Reuse an Orcade checkout or clone
https://github.com/humanbydefinition/orcade if needed.
Run the build on macOS, Linux, or in WSL on Windows.

1. Check .orca/core-builds/melonds/melonds.wasm. Reuse it if its SHA-256 is
   f73e96e4ea4792011cd09d852b0a3636b9cc156552edfe8779d78b80259c2322.
2. If a build is needed, use the Node.js version in .nvmrc, Emscripten 4.0.10,
   Git, CMake, a CMake build tool such as Make, and tar. Reuse an existing SDK if
   available. Activate Emscripten and source emsdk_env.sh in the build shell.
   Set DS_ANYWHERE to a checkout of https://github.com/brxxn/ds-anywhere.git at
   revision 53c7c6cb362560a9e362ae754a162f638fa3cd64. From the Orcade root, run:

   node scripts/vendor/melonds/build.mjs "$DS_ANYWHERE"

3. Give me the absolute path to the verified WASM or explain what blocked the
   build. Leave tracked files and the Orca profile untouched. I’ll import it
   through Settings → Emulator cores → Manage → melonDS → Import.
```

</details>

## Build the FCEUmm core

You also need Bash, curl, and tar. Run these commands from the Orcade checkout.

```sh
/path/to/emsdk/emsdk install 4.0.10
/path/to/emsdk/emsdk activate 4.0.10
source /path/to/emsdk/emsdk_env.sh
node scripts/vendor/fceumm/build.mjs
```

Import `.orca/core-builds/fceumm/fceumm.wasm`. Only standard `.nes` cartridges are supported. Famicom Disk System games (`.fds`) need a BIOS file and are not supported yet.

<details>
<summary>Build with a coding agent</summary>

```text
Prepare the FCEUmm core. Reuse an Orcade checkout or clone
https://github.com/humanbydefinition/orcade if needed.
Run the build on macOS, Linux, or in WSL on Windows.

1. Check .orca/core-builds/fceumm/fceumm.wasm. Reuse it if its SHA-256 is
   b1061653fabfffdc528b75ec80656cc6f2ab8c75becd8c2b129a2e962f4494b6.
2. If a build is needed, use the Node.js version in .nvmrc, Emscripten 4.0.10,
   Bash, curl, and tar. Reuse an existing SDK if available. Activate Emscripten
   and source emsdk_env.sh in the build shell. From the Orcade root, run:

   node scripts/vendor/fceumm/build.mjs

3. Give me the absolute path to the verified WASM or explain what blocked the
   build. Leave tracked files and the Orca profile untouched. I’ll import it
   through Settings → Emulator cores → Manage → FCEUmm → Import.
```

</details>

## Local build notes

The Snes9x, melonDS, and FCEUmm build outputs are intended for local use. Keep the WASM
on your device. Distribution of any of these binaries comes with obligations under
its core and dependency licenses.

All three build commands accept `--output <directory>` to write the artifacts to a
different local folder. Choose a directory under `.orca/core-builds/` or
outside the Orcade checkout. Each build replaces its own artifacts and
preserves other files in the output folder.

Orcade verifies each core’s file size and SHA-256 hash when you import it and when a game starts. For source revisions, licenses, and instructions to refresh the bundled JavaScript, see the [third-party notices](../THIRD_PARTY_NOTICES.md#emulator-cores).
