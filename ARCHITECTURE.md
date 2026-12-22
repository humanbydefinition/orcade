# Orcade architecture

Orcade runs NES, Game Boy, Game Boy Color, Game Boy Advance, SNES, and
Nintendo DS games in Orca. Users can play from the sidebar, open the library in a
`.orcade` launcher tab, or open a ROM directly in an editor tab. The plugin
ships adapters, licenses, and build recipes; users install the emulator core
WebAssembly files in each Orca profile.

## Runtime boundaries

The [plugin manifest](orca-plugin.json) declares the trusted worker, sidebar
panel, and custom editors. Orca loads the entry modules and local assets from
the plugin directory.

| Runtime | Entry points and responsibilities |
| --- | --- |
| Orca trusted worker (Node.js) | [Worker entry](src/worker/index.ts). Tracks active-session leases and agent status, queues control commands, updates the Orca status bar, and writes screenshot PNGs to disk. |
| Browser frames | [Sidebar](src/entries/panel.html) and [editor](src/entries/editor.html). The frames own the UI, library, save access, input, and session lifecycle. The editor entry handles both raw ROM files and the launcher. |
| Nintendo DS Web Worker | [melonDS worker](src/emulators/melonds/worker.js). Runs the melonDS WebAssembly core off the browser main thread from verified local bytes supplied in a typed boot request. The frame uses a [worker client](src/emulators/melonds/worker-client.ts) and a [message protocol](src/emulators/melonds/protocol.ts) to send requests and receive frames and audio. |
| NES Web Worker | [FCEUmm worker](src/emulators/fceumm/worker.js). Runs the FCEUmm WebAssembly core off the browser main thread from verified local bytes. The Orcade C++ bridge implements the libretro frontend inside the core module; the frame uses a [worker client](src/emulators/fceumm/worker-client.ts) and a [message protocol](src/emulators/fceumm/protocol.ts) with the same request, frame, and battery-dirty shape as melonDS. |
| Audio rendering thread | [melonDS worklet](src/emulators/melonds/worklet.js), [NES worklet](src/emulators/fceumm/worklet.js), [mGBA worklet](vendor/mgba/mgba-worklet.js), and [Snes9x worklet](vendor/snes9x/snes9x-worklet.js). Buffer and play PCM audio. |

The browser frames use the [Orca frame adapters](src/orca/frame/) to request
leases, poll commands, and read settings. The trusted worker and browser frames
share [request and state types](src/shared/protocol.ts). The Nintendo DS and
NES emulation workers each have their own protocol and lifecycle.

## Key flows

### Local emulator cores

The [shared core store](src/emulators/core-store.ts) owns OPFS
`emulator-cores/` records: `mgba.wasm`, `melonds.wasm`, `fceumm.wasm`, and
`snes9x.core`.
[Core-specific wrappers](src/emulators/) verify exact length and SHA-256 before
installation and on every startup read. `snes9x.core` holds the verified
standalone, firmware-stripped WASM. The store verifies the input in memory
before a writable handle opens and publishes the accepted
input in one write. Mutations serialize across frames with Web Locks
(`orcade.core.<file>`); a failed first write removes only an empty file and
preserves a completed import from another surface.

[Settings](src/player/ui/dock/settings-view.ts) opens one [shared core dialog](src/player/ui/dock/core-dialog.ts)
for all cores. The [core availability module](src/emulators/core-availability.ts)
provides status and install counts to the library, editor, and dialog.
Imports and removals affect only `emulator-cores/`; saves, slots,
library records, and play history remain. Startup failures name the core and
direct the user to **Settings → core name → Manage**. A running session keeps
the verified bytes it already received, so replacement or removal applies to
later starts.

The [SDK adapter](src/emulators/sdk/adapter.ts) passes verified mGBA and Snes9x
bytes into the bundled SDKs. Snes9x compiles the WASM before opening audio.
The [cartridge loader](vendor/snes9x/snes9x-cartridge.js) reports cartridges
that require DSP1, DSP3, or ST010 chip data as unsupported.
The [state adapter](vendor/snes9x/snes9x-state.js) converts stock
states captured during SPC700 boot for the replacement program, marks states
made during that program, and exports compatible stock-format snapshots.

Both melonDS boot paths — ordinary playback in the
[engine](src/emulators/melonds/engine.ts) and stopped-game battery validation in
[battery import](src/emulators/melonds/battery-import.ts) — acquire verified
core bytes and send them in a typed boot request. The worker hands the buffer to
Emscripten's `wasmBinary` option and has no WASM fetch fallback. Playback verifies
the core before opening its save store. Stopped-game validation verifies the
core and ROM identity, boots without SRAM or playback, checks cartridge
capacity, terminates the worker, and only then opens the save store and commits
through its journal transaction.

The NES path follows the melonDS worker shape. Playback verifies the FCEUmm
core, opens the save store, reads `sram.bin`, and sends the verified bytes to
the [FCEUmm worker](src/emulators/fceumm/worker.js) in a typed boot request.
The worker hands the buffer to the vendored glue's `wasmBinary` option; the
glue has no WASM fetch fallback. The [bridge](scripts/vendor/fceumm/bridge.cpp)
inside the module serves the cartridge from memory through libretro extended
game info, converts XRGB8888 frames to RGBA, pins core options (region Auto,
overscan off, NTSC filter and HD packs compiled out), and answers no system
or save directory, so Famicom Disk System BIOS, custom palettes, and HD packs
stay unavailable. Battery RAM comes from libretro memory access; the worker
reports changes by comparing against the last flushed snapshot.

### Playback and session ownership

1. A [surface](src/surfaces/) resolves the ROM and passes it to the shared
   [player frame](src/player/frame/frame.ts). The
   [frame session runtime](src/player/frame/session-runtime.ts) creates a
   [session controller](src/session/controller.ts) for each startup attempt.
2. The controller claims a per-ROM lease before starting the engine. The
   [session host](src/orca/frame/session-host.ts) handles conflicts, confirmed
   takeovers, and re-registration when the worker loses a lease. An editor tab
   can reclaim its lease when Orca recreates its frame.
3. The [engine factory](src/emulators/factory.ts) selects FCEUmm for NES, mGBA
   for Game Boy, Game Boy Color, and Game Boy Advance, Snes9x for SNES, or
   melonDS for Nintendo DS. The controller calls `start()` to begin engine
   execution and loads the auto-save if configured.
4. The controller coordinates pause policy, engine operations, and playtime
   while the frame binds settings and input. Shutdown waits for startup and
   queued work. Nintendo DS and NES teardown release the save lock before the
   controller releases the host lease.

The HTML entries paint startup covers for the game stage and the sidebar
cartridge list. The frame renders the fixed utility bar before it hydrates
settings and layouts. The [startup view](src/ui/startup.ts) releases the covers
and unlocks surface controls when the initial content is ready. CSS handles the
fade and reduced motion. ROM replacement and later playback use the existing
player UI.

Each [worker activation](src/worker/runtime.ts) owns its registrations and
maintenance timer. It hydrates leases before pending commands and waits for
hydration before serving requests. On deactivation it disposes its
registrations and timer, then flushes pending storage writes.

The [display renderer](src/display/display-filter.ts) applies WebGL2 filters to
the emulator canvas. The frame captures a filtered PNG when available and
falls back to the raw canvas. The trusted worker handles the file write.

### Library and play history

[Library workflows](src/library/workflows/) coordinate ROM inspection, import,
folder rescans, DAT metadata updates, and play history. The
[IndexedDB adapters](src/storage/indexed-db/) own persistence. Content and ROM
bytes use the full SHA-1 of the original file. Locations link folder paths or
editor imports to that content, so multiple locations can refer to the same
ROM. DAT matching can also use canonical hashes derived from ROM content.

A [folder rescan](src/library/workflows/rescan-source.ts) prepares a plan for
confirmation and commits it in one IndexedDB transaction. The
[scan adapter](src/storage/indexed-db/scan.ts) checks that the records still
match the plan before applying it. A rescan preserves existing locations under
unreadable archive paths.

The [playtime tracker](src/session/playtime.ts) counts active play and sends
checkpoints to the [playtime adapter](src/storage/indexed-db/playtime.ts).
Checkpoint totals use the ROM hash and session ID to avoid double counting.
The [frame adapter](src/player/frame/playtime-sync.ts) broadcasts updates to
other frames.

### Save storage and transfers

Saves live in the origin private file system (OPFS), under a namespace derived
from the engine, system, and full ROM hash. The sidebar, launcher, and raw ROM
editor can use the same saves for the same ROM.

- [Save-state transfer](src/saves/state-transfer.ts) detects input formats by
  their headers and unwraps supported containers. RZIP v1 uses zlib and v2
  uses the bundled [Zstandard decoder](src/saves/zstd.ts). The selected engine
  validates the payload before updating the slot. The single export action
  writes raw core bytes with a RetroArch-style filename. See
  [save compatibility](docs/saves.md#transfer-save-states) for supported formats.
- The [melonDS engine](src/emulators/melonds/engine.ts) wraps stored slot states
  with the ROM namespace. It still accepts earlier Orcade exports with that
  header. The [emulation worker](src/emulators/melonds/worker.js) checks the
  format and cartridge fields of external melonDS 12.1 states before loading
  them. For slot writes, the state file is authoritative and thumbnails are
  optional.
- The [Nintendo DS save store](src/emulators/melonds/save-store.ts) holds a
  Web Lock for persistent writes. Before replacing a battery save it records
  the prior bytes or the fact that the file was absent. On the next open, an
  uncommitted journal restores the prior battery save. A committed journal
  keeps the new save and finishes clearing the old auto-save. Recovery
  removes the journal after the required work succeeds.
- A [Nintendo DS battery import from the library](src/emulators/melonds/battery-import.ts)
  checks the save capacity using the stored ROM in a temporary core and
  commits through the same save store. It does not open a play session.
- The [NES engine](src/emulators/fceumm/engine.ts) stores raw FCEUmm state
  payloads without a wrapper, matching the SDK engines. Its [save store](src/emulators/fceumm/save-store.ts)
  uses the [same recovery journal](src/saves/battery-import-journal.ts) as
  Nintendo DS. A live import commits after the core accepts the SRAM. Library
  imports and exports use the same namespace lock and recover pending work
  before accessing the save. After commit, removing the auto-save state is
  required and removing its thumbnail is best effort.

## Directory map

| Path | Responsibility |
| --- | --- |
| [`src/entries/`](src/entries/) | HTML and TypeScript entry points for the sidebar and editor. |
| [`src/surfaces/`](src/surfaces/) | Sidebar, launcher, raw ROM editor, and shared library view composition. |
| [`src/library/`](src/library/) | Cartridge and catalog rules in `catalog/`, DAT parsing and matching in `dat/`, operations in `workflows/`, and browser views and dialogs in `ui/`. |
| [`src/storage/indexed-db/`](src/storage/indexed-db/) | Database connection and schema, catalog and scan writes, DAT projection, preferences, and playtime. |
| [`src/player/`](src/player/) | Frame and session coordination in `frame/`, player controls and utility dock in `ui/`. |
| [`src/session/`](src/session/) | Playback lifecycle, pause policy, save operations, agent state, command polling, and playtime tracking. |
| [`src/input/`](src/input/) and [`src/settings/`](src/settings/) | Keyboard and gamepad layouts, input boundaries, typed settings, and filter keys. |
| [`src/emulators/`](src/emulators/) | Engine interface and factory, shared SDK adapter, Nintendo DS engine, worker, audio, input, and save store, and the FCEUmm NES engine, worker, audio, input, and save store. |
| [`src/display/`](src/display/) | Stage geometry, filter presets, GLSL assets, and WebGL2 program creation and rendering. |
| [`src/saves/`](src/saves/) | OPFS access, namespaces and slot filenames, battery and state-transfer codecs, and the adapter for the bundled Zstandard decoder. |
| [`src/orca/`](src/orca/) and [`src/worker/`](src/worker/) | Orca type extensions and frame adapters, plus the trusted worker and its host handlers. |
| [`src/shared/`](src/shared/) | ROM and binary helpers, hashing, ZIP decoding, names, IDs, and shared worker and frame types. |
| [`src/ui/`](src/ui/) and [`src/styles/`](src/styles/) | Shared DOM components, lifecycle and theme helpers, and styles. |
| [`vendor/`](vendor/) | Bundled emulator SDKs, glue, audio worklets, the fzstd decoder, licenses, and provenance. Users install emulator WASM binaries locally per profile. |
| [`scripts/vendor/`](scripts/vendor/) | Build recipes, fixture provisioning, maintainer refresh tools, SDK patches, and the native melonDS bridge source. |
| [`assets/`](assets/) | Plugin icons and listing artwork. |

Vendor tooling lives with the core it maintains. `scripts/vendor/mgba/` refreshes
the pinned npm SDK. `scripts/vendor/snes9x/`, `scripts/vendor/melonds/`, and
`scripts/vendor/fceumm/` build and verify their pinned WASM. `scripts/vendor/sdk/` contains the refresh pipeline
and patches shared by mGBA and Snes9x. `scripts/vendor/shared/` contains artifact
verification, staged output, and fixture definitions. Local build outputs go
under `.orca/core-builds/` or outside the checkout and replace only their
generated files. Maintainer refreshes replace the corresponding tracked vendor
directory from a clean stage.

## Dependency rules

The [source-graph tests](tests/contracts/architecture.test.ts) use the
TypeScript parser to inspect static imports, type-only imports, re-exports,
literal dynamic imports, and literal `new URL(..., import.meta.url)` asset
references. They check the following boundaries.

- Production modules under `src/` contain no test files. Relative module
  references and literal asset URLs must resolve.
- Production module imports must be acyclic, including type-only dependencies.
- Emulator adapters import their bundled dependencies from `vendor/`. The save
  decoder adapter in `src/saves/zstd.ts` imports `vendor/fzstd/fzstd.js`.
- Modules under `src/shared/` only import other shared modules. Shared code
  can use cross-runtime APIs such as Web Crypto and Web Streams.
- The trusted worker imports its own modules, shared modules, `orca/worker`,
  and `node:` built-ins. Browser code cannot import trusted-worker modules or
  `node:` built-ins.
- Catalog, DAT, settings, and session policy stay separate from UI, Orca, and
  IndexedDB adapters. Library workflows may use IndexedDB directly.

The graph checks module dependencies. The runtime and integration tests verify
behaviors such as startup, release of resources, lease recovery, and save
ordering.

## User-data invariants

Keep these identifiers and formats stable. Changes need compatibility handling
and tests that cover existing data.

| Contract | Current identifiers and layout |
| --- | --- |
| [IndexedDB schema](src/storage/indexed-db/schema.ts) | Database `orcade-player`, version `6`. Stores `contents`, `locations`, `blobs`, `sources`, `prefs`, `dat`, `playtime`, `playtimeSessions`, and `stats`. The `locations` store has `contentId` and `sourceId` indexes. |
| ROM identity | Full raw SHA-1 for content records, session leases, and saves. Canonical hashes are additional DAT matching metadata. |
| [OPFS layout](src/saves/opfs.ts) and [slot names](src/saves/slots.ts) | `<engine>/<system>.<sha1>/`. Engine directory names are `mgba`, `snes9x`, `melonds`, and `fceumm`. Save files include `sram.bin`, `slot_N.state`, and `slot_N.png`. The mGBA and Snes9x SDKs also recognize `slot_N.lock`. Manual slot indices run from `0` to `7`. Auto-save uses `9`. |
| [Local emulator cores](src/emulators/core-store.ts) | `emulator-cores/mgba.wasm`, `emulator-cores/melonds.wasm`, `emulator-cores/fceumm.wasm`, and `emulator-cores/snes9x.core` in OPFS. Exact length and SHA-256 are verified before installation and startup. `snes9x.core` stores the verified standalone, firmware-stripped Snes9x build. |
| Core mutation coordination | Web Lock `orcade.core.<file>` serializes install and removal of one core record across frames. Publishing uses one OPFS writable close; failed first installs remove only an empty file. |
| Nintendo DS and NES persistence | Web Lock `orcade.save.<namespace>` and battery import journal `.orcade-battery-import-v1`. Nintendo DS save states use the slot header `ORCADE-MELONDS-1\n<namespace>\n`. |
| Frame preferences and identity | IndexedDB preference `lastId` holds the last selected cartridge ID. The ROM editor uses `sessionStorage` key `orcade.editor.session.<sha1>`. |
| Playtime notifications | `BroadcastChannel` name `orcade-playtime` and frame event `orcade-playtime-changed`. |
| Orca integration | Manifest contribution IDs, registered extensions, capabilities, settings keys and defaults, request and event names, and worker storage keys `activeSessions` and `pendingCommands`. |

## Tests

| Location | Coverage |
| --- | --- |
| [`tests/contracts/`](tests/contracts/) | Source boundaries, manifest and packaged assets, and reopening records in the first public IndexedDB schema. |
| [`tests/unit/node/`](tests/unit/node/) | Shared helpers, library and session policy, save codecs, worker logic, and maintainer vendoring tools. |
| [`tests/unit/jsdom/`](tests/unit/jsdom/) | Display filters, SDK startup cleanup, and shared DOM components. |
| [`tests/integration/node/`](tests/integration/node/) | IndexedDB and OPFS adapters, battery save recovery, and [real-core compatibility](tests/integration/node/core-compatibility/) for Snes9x, melonDS, and FCEUmm. |
| [`tests/integration/jsdom/`](tests/integration/jsdom/) | Browser surfaces, library workflows and views, emulator adapters, Orca frame host, and player frame and dock. |
| [`tests/orca/`](tests/orca/) | Worker requests, registrations, and disposal through the Orca host test kit. |
| [`tests/fixtures/`](tests/fixtures/), [`tests/harness/`](tests/harness/), and [`tests/setup/`](tests/setup/) | Compatibility data, test doubles, and environment setup. |

[Vitest](vitest.config.ts) routes the portable tests by directory into five
projects. The main CI job and `npm run check` share `npm run check:ci` for
formatting, lint, and coverage. The compatibility job builds the pinned WASM
fixtures and runs `npm run test:cores` to verify the fixtures and require them
for the real-core tests. Ordinary test runs skip tests that need missing
fixtures. `npm run check` also runs type checking, manifest and entry
validation, and `npm run test:orca`, which includes the Orca host suite. See
[Contributing](CONTRIBUTING.md#quick-start) for local setup and fixture
provisioning commands.
