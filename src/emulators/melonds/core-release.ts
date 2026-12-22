/** Pinned Orcade-compatible melonDS WebAssembly artifact. */
export const MELONDS_CORE_RELEASE = {
	version: '53c7c6cb',
	fileName: 'melonds.wasm',
	byteLength: 808854,
	sha256: 'f73e96e4ea4792011cd09d852b0a3636b9cc156552edfe8779d78b80259c2322',
	upstreamRevision: '53c7c6cb362560a9e362ae754a162f638fa3cd64',
	emscripten: '4.0.10',
	sourceUrl: 'https://github.com/humanbydefinition/orcade/blob/main/docs/emulator-cores.md#build-the-melonds-core',
	sourceLabel: 'Manual build instructions',
	instructions: 'Then import this file:',
	expectedPath: 'melonds.wasm',
	accept: '.wasm',
	build: {
		command: 'node scripts/vendor/melonds/build.mjs "$DS_ANYWHERE"',
		outputPath: '.orca/core-builds/melonds/melonds.wasm',
	},
} as const;
