import { describe, expect, it } from 'vitest';
// @ts-expect-error The Node maintainer scripts do not emit declaration files.
import { patchMelonDsGlue } from '../../../../scripts/vendor/melonds/glue.mjs';
// @ts-expect-error The Node maintainer scripts do not emit declaration files.
import { patchPlatform } from '../../../../scripts/vendor/melonds/platform.mjs';
// @ts-expect-error The Node maintainer scripts do not emit declaration files.
import { replaceOnce } from '../../../../scripts/vendor/shared/patch.mjs';

const platform = `#include "frontend/wasm/WasmEmulator.h"
namespace Platform {
  void SignalStop() {
    ((wasmelon::WasmEmulator*)userdata)->handleShutdown();
  }
  void WriteNDSSave() {
    // I'm going to ignore writeoffset/writelen for now.
    ((wasmelon::WasmEmulator*)userdata)->writeSave(savedata, savelen);
  }
  void Addon_RumbleStart() {
    ((wasmelon::WasmEmulator*)userdata)->startRumble();
  }
  void Addon_RumbleStop() {
    ((wasmelon::WasmEmulator*)userdata)->stopRumble();
  }
  int MP_SendPacket() { }
  int MP_RecvPacket() { }
  int MP_SendCmd() { }
  int MP_SendReply() { }
  int MP_SendAck() { }
  int MP_RecvHostPacket() { }
  int MP_RecvReplies() { }
  int Net_SendPacket() { }
  int Net_RecvPacket() { }
  void* DynamicLibrary_LoadFunction(const char* name) {}
}`;

describe('vendoring patches', () => {
	it('applies replacements literally, including dollar signs', () => {
		expect(replaceOnce('before anchor after', 'anchor', '$&', 'literal replacement')).toBe('before $& after');
	});

	it.each(['missing', 'anchor anchor'])('rejects a patch unless the anchor matches once (%s)', (source) => {
		expect(() => replaceOnce(source, 'anchor', '', 'test patch')).toThrow(/matched .*test patch/);
	});

	it('applies bridge callbacks and fills empty platform stubs', () => {
		const result = patchPlatform(platform);
		expect(result).toContain('void orcadeStop();\nvoid orcadeSaveDirty();');
		expect(result).toContain('    orcadeStop();');
		expect(result).toContain('    orcadeSaveDirty();');
		expect(result).not.toContain('WasmEmulator');
		expect(result).toContain('int MP_SendPacket() { return 0; }');
		expect(result).toContain('void* DynamicLibrary_LoadFunction(const char* name) { return nullptr; }');
	});

	it('rejects duplicate platform stubs even when their signatures differ', () => {
		const duplicate = platform + '\nint MP_SendPacket(int length) {}';
		expect(() => patchPlatform(duplicate)).toThrow(/expected one MP_SendPacket stub/i);
	});

	it('rejects a platform stub that already has an implementation', () => {
		const changed = platform.replace('int Net_RecvPacket() { }', 'int Net_RecvPacket() { return 1; }');
		expect(() => patchPlatform(changed)).toThrow(/expected one Net_RecvPacket stub/i);
	});

	it('disables the generated melonDS glue WASM URL and fetch fallback', () => {
		const source = [
			'function findWasmBinary(){if(Module["locateFile"]){return locateFile("melonds.wasm")}return new URL("melonds.wasm",import.meta.url).href}',
			'async function getWasmBinary(binaryFile){if(!wasmBinary){try{var response=await readAsync(binaryFile);return new Uint8Array(response)}catch{}}return getBinarySync(binaryFile)}',
			'async function instantiateAsync(binary,binaryFile,imports){if(!binary&&typeof WebAssembly.instantiateStreaming=="function"){try{var response=fetch(binaryFile,{credentials:"same-origin"});var instantiationResult=await WebAssembly.instantiateStreaming(response,imports);return instantiationResult}catch(reason){err(`wasm streaming compile failed: ${reason}`);err("falling back to ArrayBuffer instantiation")}}return instantiateArrayBuffer(binaryFile,imports)}',
			'var info=getWasmImports();wasmBinaryFile??=findWasmBinary();var result=await instantiateAsync(wasmBinary,wasmBinaryFile,info);',
		].join('\n');
		const patched = patchMelonDsGlue(source);
		expect(patched).not.toContain('fetch(binaryFile');
		expect(patched).not.toContain('WebAssembly.instantiateStreaming');
		expect(patched).toContain('if(!wasmBinary)throw new Error("Nintendo DS core bytes are required.")');
		expect(patched).toContain('wasmBinaryFile??="melonds.wasm"');
	});
});
