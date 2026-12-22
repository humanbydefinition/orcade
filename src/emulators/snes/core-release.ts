/** The firmware-stripped WebAssembly build matched to Orcade's Snes9x loader. */
export const SNES_CORE_RELEASE = {
	version: '0.3.1',
	fileName: 'snes9x.core',
	wasmFileName: 'snes9x.wasm',
	byteLength: 2139214,
	sha256: 'ce3d7abf7f56a53c0d85477df7456b1d92470da711d733d8e3660499d3616980',
	upstreamRevision: 'b5cc7651f9fc02189cb51b5a43848877db5aec42',
	sdkRevision: 'ba69da1a91729518e1ede1fe4789df2752a1053f',
	romdevRevision: 'ef6deb4c36e35a6fb2b8fb582e44d0d21960023b',
	emscripten: '7.0.0',
	sourceUrl: 'https://github.com/humanbydefinition/orcade/blob/main/docs/emulator-cores.md#build-the-snes9x-core',
	sourceLabel: 'Manual build instructions',
	instructions: 'Then import this file:',
	expectedPath: '.orca/core-builds/snes9x/snes9x.wasm',
	accept: '.wasm',
	build: {
		command: 'node scripts/vendor/snes9x/build.mjs',
		outputPath: '.orca/core-builds/snes9x/snes9x.wasm',
	},
} as const;
