# Snes9x audio upload fixtures

The generated homebrew in [cart.mjs](cart.mjs) pauses the audio loader at six
points, including a page wrap and a new destination block. The integration
tests load and resume each snapshot and verify the bytes uploaded to audio RAM.

[core.mjs](core.mjs) captures the six snapshots from the stripped core during
the test run. To recreate stock Snes9x v12 snapshots, it sets the saved
audio-processor fields to the values observed at each pause point on
`@wasm-gaming/snes9x-wasm` 0.3.1. The repository stores only the homebrew source
and the field values needed to reproduce those snapshots.

Build the [firmware-stripped Snes9x core](../../../docs/emulator-cores.md#build-the-snes9x-core)
and run `node scripts/vendor/provision-fixtures.mjs` to copy it to
`.orca/core-builds/fixtures/snes9x.wasm`, then run `npm run test:cores`.
