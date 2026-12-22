import { replaceOnce } from '../shared/patch.mjs';

/**
 * Remove the generated glue's default WASM URL and fetch fallback so the
 * worker can only instantiate bytes supplied by the verified local core store.
 *
 * @param source Generated melonds.js text.
 * @returns Patched generated glue.
 */
export function patchMelonDsGlue(source) {
	source = replaceOnce(
		source,
		'function findWasmBinary(){if(Module["locateFile"]){return locateFile("melonds.wasm")}return new URL("melonds.wasm",import.meta.url).href}',
		'function findWasmBinary(){throw new Error("Nintendo DS core bytes are required.")}',
		'melonds.js: disable the default WASM URL'
	);
	source = replaceOnce(
		source,
		'async function getWasmBinary(binaryFile){if(!wasmBinary){try{var response=await readAsync(binaryFile);return new Uint8Array(response)}catch{}}return getBinarySync(binaryFile)}',
		'async function getWasmBinary(binaryFile){if(!wasmBinary)throw new Error("Nintendo DS core bytes are required.");return new Uint8Array(wasmBinary)}',
		'melonds.js: disable the WASM fetch fallback'
	);
	source = replaceOnce(
		source,
		'async function instantiateAsync(binary,binaryFile,imports){if(!binary&&typeof WebAssembly.instantiateStreaming=="function"){try{var response=fetch(binaryFile,{credentials:"same-origin"});var instantiationResult=await WebAssembly.instantiateStreaming(response,imports);return instantiationResult}catch(reason){err(`wasm streaming compile failed: ${reason}`);err("falling back to ArrayBuffer instantiation")}}return instantiateArrayBuffer(binaryFile,imports)}',
		'async function instantiateAsync(binary,binaryFile,imports){if(!binary)throw new Error("Nintendo DS core bytes are required.");return instantiateArrayBuffer(binaryFile,imports)}',
		'melonds.js: require local WASM bytes before streaming fetch'
	);
	source = replaceOnce(
		source,
		'wasmBinaryFile??=findWasmBinary();var result=await instantiateAsync(wasmBinary,wasmBinaryFile,info);',
		'if(!wasmBinary)throw new Error("Nintendo DS core bytes are required.");wasmBinaryFile??="melonds.wasm";var result=await instantiateAsync(wasmBinary,wasmBinaryFile,info);',
		'melonds.js: do not resolve a default WASM path when local bytes are supplied'
	);
	return source;
}
