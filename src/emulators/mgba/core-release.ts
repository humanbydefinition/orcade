/** The upstream WebAssembly binary matched to Orcade's mGBA loader. */
export const MGBA_CORE_RELEASE = {
	version: '0.3.1',
	fileName: 'mgba.wasm',
	packagePath: 'package/dist/mgba/mgba.wasm',
	downloadUrl: 'https://registry.npmjs.org/@wasm-gaming/mgba-wasm/-/mgba-wasm-0.3.1.tgz',
	byteLength: 810352,
	sha256: '18067e5ab559786a75b891687de2bb622dbfad04adc0cfefa878c244f1f8e50f',
	sourceUrl: 'https://www.npmjs.com/package/@wasm-gaming/mgba-wasm/v/0.3.1',
	sourceLabel: 'Package details',
	downloadLabel: 'Download mGBA WASM 0.3.1',
	instructions: 'Extract the archive, then import this file:',
	expectedPath: 'package/dist/mgba/mgba.wasm',
	accept: '.wasm',
} as const;
