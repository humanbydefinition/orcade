# Third-party notices

Orcade’s own code is licensed under the [MIT License](LICENSE), except where
noted. Third-party components retain the licenses listed below.

## Emulator cores

### mGBA

- **Upstream and version** — [mGBA revision `c034660`](https://github.com/mgba-emu/mgba/tree/c034660f007c543233f1cadeb0ca13c71afd8f41),
  built by [`@wasm-gaming/mgba-wasm` 0.3.1](https://www.npmjs.com/package/@wasm-gaming/mgba-wasm/v/0.3.1)
  from [SDK source revision `feb5056`](https://github.com/wasm-gaming/mGBA-wasm/tree/feb5056a1980c41aa2f7262faea4aabb70f2cb59).
- **Licenses** — The shipped SDK files and Orcade’s modifications are under
  [MPL 2.0](vendor/mgba/LICENSE). Each JavaScript file in `vendor/mgba/` carries
  the MPL notice.
- **Bundled files** — The loader, SDK, audio worklet, MPL license, and provenance in
  [`vendor/mgba/`](vendor/mgba/). Users extract the WASM from the upstream package
  and import it locally. Orcade verifies its exact length and SHA-256 before
  installation and use.
- **Local changes** — [Shared SDK changes](#shared-mgba-and-snes9x-sdk-changes).
  The adapter compiles and instantiates the verified local core bytes without a
  default WASM URL. State imports read the native core payload and discard the
  extra save data that libretro can append.
- **Build and refresh** — Get the core from the pinned npm package. Run
  `node scripts/vendor/mgba/refresh.mjs` to verify the core hash, fetch the pinned
  MPL 2.0 license text, and reapply Orcade’s
  [mGBA SDK patches](scripts/vendor/mgba/sdk-patches.mjs) and the license notice
  to the shipped JavaScript.

### Snes9x

- **Upstream and version** — [Snes9x revision `b5cc7651`](https://github.com/snes9xgit/snes9x/tree/b5cc7651f9fc02189cb51b5a43848877db5aec42),
  with the [WASM Gaming SDK 0.3.1](https://github.com/wasm-gaming/snes9x-wasm/tree/3ceceaa1d8dde676d8ab02179ee56489341672f1)
  and its pinned [WASM build recipe](https://github.com/wasm-gaming/snes9x-wasm/tree/ba69da1a91729518e1ede1fe4789df2752a1053f).
- **Licenses** — The shipped WASM Gaming SDK wrapper is
  [MIT-licensed](#wasm-gaming-sdk-and-engine-specs). The
  [Snes9x license](vendor/snes9x/LICENSE) covers the core’s noncommercial terms,
  and the replacement IPL uses the pinned [romdev MIT license][romdev-license].
  The local build includes both notices and compiles Shay Green’s
  [SPC DSP][snes9x-spc-dsp], whose source header specifies
  [LGPL-2.1-or-later][lgpl-2.1].
- **Bundled files** — The JavaScript glue, SDK, audio worklet, cartridge and state
  helpers, license, and [build provenance](vendor/snes9x/CORE.json) in
  [`vendor/snes9x/`](vendor/snes9x/). Users build and import the pinned WASM
  separately. Orcade does not include the original SPC700 boot ROM or chip data.
- **Local changes** — [Shared SDK changes](#shared-mgba-and-snes9x-sdk-changes).
  The [Snes9x SDK patches](scripts/vendor/snes9x/sdk-patches.mjs) load the
  verified local core and handle portable save states.
  The build replaces the original SPC700 boot program with
  [romdev’s implementation][romdev-ipl]
  and removes embedded chip tables and firmware loading. Orcade rejects cartridges that require
  DSP1, DSP3, or ST010 data. Save-state import and export translate
  the two boot programs' in-progress audio uploads without changing saved slots.
- **Build and refresh** — Use Emscripten 7.0.0 and run
  `node scripts/vendor/snes9x/build.mjs` to build and verify the importable core.
  Maintainers can pass `--refresh-vendor` to patch the pinned SDK and refresh
  shipped files. This command uses a temporary npm cache and retains only
  the SDK files it needs from the upstream package.

### melonDS

- **Upstream and version** — [melonDS](https://github.com/melonDS-emu/melonDS)
  via [DS Anywhere at revision
  `53c7c6cb`](https://github.com/brxxn/ds-anywhere/tree/53c7c6cb362560a9e362ae754a162f638fa3cd64/wasmelonDS).
  The pinned checkout supplies the corresponding core source, including its
  bundled dependencies.
- **Licenses** — The repository includes the [GNU GPL v3 text](vendor/melonds/LICENSE)
  for the core and Orcade’s GPL-3.0-or-later C++ bridge. The locally built WASM
  embeds DraStic FreeBIOS under its [BSD-style license][freebios-license]. The
  pinned [core build][melonds-core-build] also includes
  [Teakra][teakra] (MIT), [FatFs][fatfs] (BSD-style), [xxHash][xxhash]
  (BSD-2-Clause), [tiny-AES-c][tiny-aes] (Unlicense), and
  [Steve Reid’s SHA-1 implementation][sha1] (public domain).
  The build places the GPL text and the FreeBIOS notice beside the WASM.
- **Bundled files** — The JavaScript glue, GPL license, and provenance in
  [`vendor/melonds/`](vendor/melonds/), with
  [SHA-256 checksums](vendor/melonds/SHA256SUMS) for the shipped files.
  Users build the pinned source and import `melonds.wasm`,
  which Orcade verifies by exact length and SHA-256 before installation and use.
- **Local changes** — The [C++ bridge](scripts/vendor/melonds/bridge.cpp) and
  [patched WASM platform](scripts/vendor/melonds/platform.mjs)
  use single-threaded software rendering and boot the game directly with
  FreeBIOS and generated firmware. The [generated glue patch](scripts/vendor/melonds/glue.mjs)
  removes the default WASM URL and fetch fallback so the worker only
  instantiates verified local bytes.
- **Build and refresh** — Use Emscripten 4.0.10 and run
  `node scripts/vendor/melonds/build.mjs /path/to/ds-anywhere` with the pinned
  checkout to write `.orca/core-builds/melonds/`. The Settings dialog provides a
  copyable build prompt for coding agents alongside the manual recipe.
  Maintainers run the same command with `--refresh-vendor` to refresh tracked
  glue, license, and provenance without bundling the WASM. The
  [build script](scripts/vendor/melonds/build.mjs) applies the platform and glue
  changes, normalizes temporary source paths with `-ffile-prefix-map` so clean
  builds are byte-reproducible, and rejects unpinned WASM bytes.

### FCEUmm

- **Upstream and version** — [libretro FCEUmm revision
  `fb919fb6`](https://github.com/libretro/libretro-fceumm/tree/fb919fb6fa881aaa6279b765d480220579e5c606),
  built from the pinned tarball by Orcade's
  [build script](scripts/vendor/fceumm/build.mjs).
- **Licenses** — The FCEUmm core files are under the GNU GPL v2 or later;
  [upstream's GPL text](vendor/fceumm/LICENSE) ships with the glue. Orcade's
  [C++ bridge](scripts/vendor/fceumm/bridge.cpp) is GPL-2.0-or-later. The
  compiled libretro-common subset carries the RetroArch team's MIT-style
  per-file licenses. The build compiles the core with `HAVE_NTSC=0` and
  `HAVE_HDPACK=0`, so the LGPL-2.1 nes_ntsc filter and the HD-pack code are
  not in the resulting WASM.
- **Bundled files** — The JavaScript glue, GPL license, and provenance in
  [`vendor/fceumm/`](vendor/fceumm/), with
  [SHA-256 checksums](vendor/fceumm/SHA256SUMS) for the shipped files. Users
  build the pinned source and import `fceumm.wasm`, which Orcade verifies by
  exact length and SHA-256 before installation and use.
- **Local changes** — The bridge implements the libretro frontend callbacks:
  in-memory cartridge loading through extended game info, XRGB8888 to RGBA
  frame conversion, audio batching, and the player 1 joypad mask. It pins
  core options (region Auto, pixel-perfect aspect, default palette, overscan
  and NTSC filter off), answers no system or save directory, and the build
  adds the libretro-common objects the upstream Emscripten archive leaves to
  the frontend. The generated glue patch removes the default WASM URL and
  fetch fallback so the worker only instantiates verified local bytes.
  Famicom Disk System games are not supported: they need a BIOS file.
- **Build and refresh** — Use Emscripten 4.0.10 and run
  `node scripts/vendor/fceumm/build.mjs` to build and verify the importable
  core from the pinned upstream tarball. The Settings dialog provides a
  copyable build prompt for coding agents alongside the manual recipe.
  Maintainers run the same command with `--refresh-vendor` to refresh the
  tracked glue, license, and provenance without bundling the WASM. The build
  script normalizes temporary source paths with `-ffile-prefix-map` so clean
  builds are byte-reproducible, and rejects unpinned WASM bytes.

### Shared mGBA and Snes9x SDK changes

- Load the AudioWorklet from a same-origin file to comply with Orca’s
  `script-src` policy. The vendoring script extracts the original worklet
  source into a separate file and replaces the Blob URL with that file’s URL.
- Accept verified local core bytes through the SDK asset API, compile the WASM
  before opening audio, and remove the default WASM URL path.
- Expand manual save-state slots from four to eight and keep auto-save in
  slot nine. Add raw save-state import and export. The SDK writes an imported
  state to its slot after the core accepts it.
- Run multiple emulated frames per tick for 2× and 4× fast-forward while
  keeping audio from the final frame.
- Support multiple key bindings per action, explicit unbound actions, and
  independent tracking of held keys.
- Add live battery-save import and export and clear the old auto-save slot
  after a battery-save import.

See the [shared SDK patches](scripts/vendor/sdk/patches/) for the implementation and patch order.

### WASM Gaming SDK and engine-specs

The Snes9x SDK wrapper (0.3.1) and the shared
[`@wasm-gaming/engine-specs` 0.6.2](https://www.npmjs.com/package/@wasm-gaming/engine-specs/v/0.6.2)
runtime declare the MIT license. The pinned packages include no separate
copyright notice for these two components. Orcade ships one copy of the
engine-specs runtime and records the applicable MIT terms below.

### Emscripten runtime

The deployed JavaScript loaders include generated runtime code from
[Emscripten 7.0.0][emscripten-7] (Snes9x),
[Emscripten 4.0.10][emscripten-4] (melonDS and FCEUmm), and the upstream mGBA
package.
The Emscripten authors offer the runtime under MIT or NCSA. Orcade includes
the MIT terms below. The loaders also include the Node.js path implementation
identified in Emscripten’s license notices.

CI rebuilds Snes9x, melonDS, and FCEUmm and compares their generated loaders with the
checked-in JavaScript. The locally built WASM files are used as test inputs.

## Display filters

Orcade adapts presets from [Libretro’s Slang shader collection][slang-shaders]
into WebGL2 shaders in [`src/display/shaders/`](src/display/shaders/). The
Filters tab’s **About** dialog links to the upstream RetroArch preset for each
filter. The table links directly to the shader sources at the same pinned revision.

| Preset | Author | License | Upstream shader source |
| --- | --- | --- | --- |
| Authentic GBC | fishku | CC0 | [Single-pass shader][authentic-gbc], [parameters][authentic-gbc-parameters], [shared code][authentic-gbc-shared], [coverage][authentic-gbc-coverage] |
| LCD 3X | Gigaherz | Public domain | [`lcd3x.slang`][lcd3x] |
| Dot matrix | Themaister | Public domain | [`dot.slang`][dot-matrix] |
| ZFast LCD | Greg Hogan | GPL-2.0-or-later | [`zfast_lcd.slang`][zfast-lcd] |
| AGB-001 | endrift | MPL-2.0 | [`agb001.slang`][agb001] |
| AGS-001 | endrift | MPL-2.0 | [LCD pass][ags001-lcd], [light pass][ags001-light] |
| ZFast CRT | Greg Hogan | GPL-2.0-or-later | [Fine-mask shader][zfast-crt], [shared implementation][zfast-crt-impl] |
| CRT aperture | EasyMode | GPL, version unspecified in the shader header | [`crt-aperture.slang`][crt-aperture] |
| CRT easymode | EasyMode | GPL, version unspecified in the shader header | [`crt-easymode.slang`][crt-easymode] |
| NewPixie CRT | Mattias Gustavsson, adapted by hunterk | MIT or Unlicense | [`newpixie-mini.slang`][newpixie-mini] |

Each shader retains its license header. The GPL shaders ship with the
[GPL 2.0 text](vendor/shaders/licenses/GPL-2.0.txt). The MPL shaders link to
[the MPL 2.0 text][mpl] in their source. Orcade’s port
splits the original shaders into GLSL ES 3.00 vertex and fragment stages,
inlines includes, replaces push constants and uniform blocks with plain
uniforms, and removes unsupported GLSL qualifiers. It shares MIT-licensed
passthrough stages and removes RetroArch’s Y-flips from NewPixie CRT.

[slang-shaders]: https://github.com/libretro/slang-shaders/tree/4227936b46c9f5a843e28031e449689c7a4df585
[authentic-gbc]: https://github.com/libretro/slang-shaders/blob/4227936b46c9f5a843e28031e449689c7a4df585/handheld/shaders/authentic_gbc/authentic_gbc_single_pass.slang
[authentic-gbc-parameters]: https://github.com/libretro/slang-shaders/blob/4227936b46c9f5a843e28031e449689c7a4df585/handheld/shaders/authentic_gbc/parameters.inc
[authentic-gbc-shared]: https://github.com/libretro/slang-shaders/blob/4227936b46c9f5a843e28031e449689c7a4df585/handheld/shaders/authentic_gbc/shared.inc
[authentic-gbc-coverage]: https://github.com/libretro/slang-shaders/blob/4227936b46c9f5a843e28031e449689c7a4df585/misc/shaders/coverage/coverage.inc
[lcd3x]: https://github.com/libretro/slang-shaders/blob/4227936b46c9f5a843e28031e449689c7a4df585/handheld/shaders/lcd3x.slang
[dot-matrix]: https://github.com/libretro/slang-shaders/blob/4227936b46c9f5a843e28031e449689c7a4df585/handheld/shaders/dot.slang
[zfast-lcd]: https://github.com/libretro/slang-shaders/blob/4227936b46c9f5a843e28031e449689c7a4df585/handheld/shaders/zfast_lcd.slang
[agb001]: https://github.com/libretro/slang-shaders/blob/4227936b46c9f5a843e28031e449689c7a4df585/handheld/shaders/mgba/agb001.slang
[ags001-lcd]: https://github.com/libretro/slang-shaders/blob/4227936b46c9f5a843e28031e449689c7a4df585/handheld/shaders/mgba/ags001.slang
[ags001-light]: https://github.com/libretro/slang-shaders/blob/4227936b46c9f5a843e28031e449689c7a4df585/handheld/shaders/mgba/ags001-light.slang
[zfast-crt]: https://github.com/libretro/slang-shaders/blob/4227936b46c9f5a843e28031e449689c7a4df585/crt/shaders/zfast_crt/zfast_crt_finemask.slang
[zfast-crt-impl]: https://github.com/libretro/slang-shaders/blob/4227936b46c9f5a843e28031e449689c7a4df585/crt/shaders/zfast_crt/zfast_crt_impl.inc
[crt-aperture]: https://github.com/libretro/slang-shaders/blob/4227936b46c9f5a843e28031e449689c7a4df585/crt/shaders/crt-aperture.slang
[crt-easymode]: https://github.com/libretro/slang-shaders/blob/4227936b46c9f5a843e28031e449689c7a4df585/crt/shaders/crt-easymode.slang
[newpixie-mini]: https://github.com/libretro/slang-shaders/blob/4227936b46c9f5a843e28031e449689c7a4df585/crt/shaders/newpixie-mini/newpixie-mini.slang

## Save-file decompression

- **Upstream and version** — [fzstd](https://github.com/101arrowz/fzstd) 0.1.1
  decodes Zstandard save chunks in pure JavaScript.
- **License** — [MIT](vendor/fzstd/LICENSE).
- **Bundled files** — The decoder and its type declarations from the npm package
  in [`vendor/fzstd/`](vendor/fzstd/). Orcade loads the decoder through its
  [save adapter](src/saves/zstd.ts).
- **Refresh** — Run `node scripts/vendor/fzstd.mjs` to extract the source and
  verify its SHA-256 checksum.

## Icons

Orcade combines SVG shapes into single paths for its [inline UI icons](src/ui/icons.ts)
and fills some icons. The plugin’s [manifest](orca-plugin.json) also uses the
Lucide gamepad icon.

| Project | Credit | License |
| --- | --- | --- |
| [Lucide 0.469.0](https://github.com/lucide-icons/lucide/tree/0.469.0) | Geometry for the UI and gamepad icons | [ISC](vendor/icons/licenses/LUCIDE-ISC.txt) |
| [Feather](https://github.com/feathericons/feather) | Cole Bemis’s icons included through [Lucide](https://lucide.dev/license), including download and upload | [MIT](vendor/icons/licenses/FEATHER-MIT.txt) |
| [Simple Icons](https://github.com/simple-icons/simple-icons/blob/3.0.0/icons/github.svg) | GitHub mark | [CC0 1.0](https://github.com/simple-icons/simple-icons/blob/3.0.0/LICENSE.md) |

GitHub retains its trademark rights.

## MIT terms for WASM Gaming, Emscripten, and Node.js

- WASM Gaming Snes9x SDK wrapper and engine-specs runtime.
- Emscripten runtime. Copyright (c) 2010-2014 Emscripten authors, see AUTHORS file.
- Node.js path code included through Emscripten. Copyright Joyent, Inc. and
  other Node contributors. All rights reserved.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

[mpl]: https://www.mozilla.org/MPL/2.0/
[romdev-license]: https://github.com/monteslu/romdev/blob/ef6deb4c36e35a6fb2b8fb582e44d0d21960023b/LICENSE
[romdev-ipl]: https://github.com/monteslu/romdev/blob/ef6deb4c36e35a6fb2b8fb582e44d0d21960023b/packages/romdevtools/scripts/spc700-ipl/ipl.asm
[snes9x-spc-dsp]: https://github.com/snes9xgit/snes9x/blob/b5cc7651f9fc02189cb51b5a43848877db5aec42/apu/bapu/dsp/SPC_DSP.cpp
[lgpl-2.1]: https://spdx.org/licenses/LGPL-2.1-or-later.html
[freebios-license]: https://github.com/brxxn/ds-anywhere/blob/53c7c6cb362560a9e362ae754a162f638fa3cd64/wasmelonDS/freebios/drastic_bios_readme.txt
[melonds-core-build]: https://github.com/brxxn/ds-anywhere/blob/53c7c6cb362560a9e362ae754a162f638fa3cd64/wasmelonDS/src/CMakeLists.txt
[teakra]: https://github.com/brxxn/ds-anywhere/blob/53c7c6cb362560a9e362ae754a162f638fa3cd64/wasmelonDS/src/teakra/LICENSE
[fatfs]: https://github.com/brxxn/ds-anywhere/blob/53c7c6cb362560a9e362ae754a162f638fa3cd64/wasmelonDS/src/fatfs/LICENSE.txt
[xxhash]: https://github.com/brxxn/ds-anywhere/blob/53c7c6cb362560a9e362ae754a162f638fa3cd64/wasmelonDS/src/xxhash/xxhash.h
[tiny-aes]: https://github.com/brxxn/ds-anywhere/blob/53c7c6cb362560a9e362ae754a162f638fa3cd64/wasmelonDS/src/tiny-AES-c/unlicense.txt
[sha1]: https://github.com/brxxn/ds-anywhere/blob/53c7c6cb362560a9e362ae754a162f638fa3cd64/wasmelonDS/src/sha1/sha1.c
[emscripten-7]: https://github.com/emscripten-core/emscripten/blob/7.0.0/LICENSE
[emscripten-4]: https://github.com/emscripten-core/emscripten/blob/4.0.10/LICENSE
