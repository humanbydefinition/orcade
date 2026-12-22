/** Pinned Orcade-compatible FCEUmm WebAssembly artifact. */
export const FCEUMM_CORE_RELEASE = {
	version: 'fb919fb6',
	fileName: 'fceumm.wasm',
	byteLength: 824811,
	sha256: 'b1061653fabfffdc528b75ec80656cc6f2ab8c75becd8c2b129a2e962f4494b6',
	upstreamRevision: 'fb919fb6fa881aaa6279b765d480220579e5c606',
	emscripten: '4.0.10',
	sourceUrl: 'https://github.com/humanbydefinition/orcade/blob/main/docs/emulator-cores.md#build-the-fceumm-core',
	sourceLabel: 'Manual build instructions',
	instructions: 'Then import this file:',
	expectedPath: '.orca/core-builds/fceumm/fceumm.wasm',
	accept: '.wasm',
	build: {
		command: 'node scripts/vendor/fceumm/build.mjs',
		outputPath: '.orca/core-builds/fceumm/fceumm.wasm',
	},
} as const;
