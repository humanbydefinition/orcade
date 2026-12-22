# FCEUmm fixture cartridges

The generated homebrew in [cart.mjs](cart.mjs) is a hand-assembled mapper 0
(NROM) program with an NES 2.0 header. It writes a frame-counter-driven
backdrop color every NMI, echoes the joypad byte and frame counter into
battery RAM at `$6000`, increments the battery counter while the A button is
held, and plays a pulse tone. The real-core tests use it to verify frame
output, audio sample counts, battery round-trips, and state save/load
determinism without any commercial ROM data.

Options select the PAL timing bit (byte 12) and the battery-backed PRG RAM
size (byte 10, 8 KiB) in the header.

Build the pinned FCEUmm core (see
[Emulator cores](../../../docs/emulator-cores.md#build-the-fceumm-core)) and
run `node scripts/vendor/provision-fixtures.mjs` to copy it to
`.orca/core-builds/fixtures/fceumm.wasm`, then run `npm run test:cores`.
