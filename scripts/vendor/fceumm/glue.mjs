import { replaceOnce } from '../shared/patch.mjs';

/**
 * Remove the generated glue's default WASM URL and fetch fallback so the
 * worker can only instantiate bytes supplied by the verified local core store.
 *
 * @param source Generated fceumm.js text.
 * @returns Patched generated glue.
 */
export function patchFceummGlue(source) {
	source = replaceOnce(
		source,
		'function findWasmBinary(){if(Module["locateFile"]){return locateFile("fceumm.wasm")}return new URL("fceumm.wasm",import.meta.url).href}',
		'function findWasmBinary(){throw new Error("FCEUmm core bytes are required.")}',
		'fceumm.js: disable the default WASM URL'
	);
	source = replaceOnce(
		source,
		'async function getWasmBinary(binaryFile){if(!wasmBinary){try{var response=await readAsync(binaryFile);return new Uint8Array(response)}catch{}}return getBinarySync(binaryFile)}',
		'async function getWasmBinary(binaryFile){if(!wasmBinary)throw new Error("FCEUmm core bytes are required.");return new Uint8Array(wasmBinary)}',
		'fceumm.js: disable the WASM fetch fallback'
	);
	source = replaceOnce(
		source,
		'async function instantiateAsync(binary,binaryFile,imports){if(!binary&&typeof WebAssembly.instantiateStreaming=="function"&&!ENVIRONMENT_IS_NODE){try{var response=fetch(binaryFile,{credentials:"same-origin"});var instantiationResult=await WebAssembly.instantiateStreaming(response,imports);return instantiationResult}catch(reason){err(`wasm streaming compile failed: ${reason}`);err("falling back to ArrayBuffer instantiation")}}return instantiateArrayBuffer(binaryFile,imports)}',
		'async function instantiateAsync(binary,binaryFile,imports){if(!binary)throw new Error("FCEUmm core bytes are required.");return instantiateArrayBuffer(binaryFile,imports)}',
		'fceumm.js: require local WASM bytes before streaming fetch'
	);
	source = replaceOnce(
		source,
		'wasmBinaryFile??=findWasmBinary();var result=await instantiateAsync(wasmBinary,wasmBinaryFile,info);',
		'if(!wasmBinary)throw new Error("FCEUmm core bytes are required.");wasmBinaryFile??="fceumm.wasm";var result=await instantiateAsync(wasmBinary,wasmBinaryFile,info);',
		'fceumm.js: do not resolve a default WASM path when local bytes are supplied'
	);
	return source;
}
