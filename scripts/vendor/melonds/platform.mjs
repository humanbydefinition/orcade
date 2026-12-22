import { replaceOnce } from '../shared/patch.mjs';

/** Adapt the pinned DS Anywhere platform to Orcade's worker bridge. */
export function patchPlatform(source) {
	function patch(find, replacement, description) {
		source = replaceOnce(source, find, replacement, `WasmPlatform.cpp: ${description}`);
	}

	patch(
		'#include "frontend/wasm/WasmEmulator.h"',
		'void orcadeStop();\nvoid orcadeSaveDirty();',
		'bridge declarations'
	);
	patch('((wasmelon::WasmEmulator*)userdata)->handleShutdown();', 'orcadeStop();', 'shutdown callback');
	const saveCallbacks = source.match(/ {4}\/\/ I'm going to ignore writeoffset[\s\S]*?(?=\n {2}\})/g) ?? [];
	if (saveCallbacks.length !== 1) throw new Error('Expected one save callback body in WasmPlatform.cpp');
	patch(saveCallbacks[0], '    orcadeSaveDirty();', 'save callback');

	patch('((wasmelon::WasmEmulator*)userdata)->startRumble();', '', 'rumble start');
	patch('((wasmelon::WasmEmulator*)userdata)->stopRumble();', '', 'rumble stop');
	for (const name of [
		'MP_SendPacket',
		'MP_RecvPacket',
		'MP_SendCmd',
		'MP_SendReply',
		'MP_SendAck',
		'MP_RecvHostPacket',
		'MP_RecvReplies',
		'Net_SendPacket',
		'Net_RecvPacket',
		'DynamicLibrary_LoadFunction',
	]) {
		const stubs = [...source.matchAll(new RegExp(`\\b(${name}\\([^\\n]*\\) \\{) *\\}`, 'g'))];
		if (stubs.length !== 1) throw new Error(`Expected one ${name} stub in WasmPlatform.cpp`);
		const [[stub, signature]] = stubs;
		const result = name === 'DynamicLibrary_LoadFunction' ? 'nullptr' : '0';
		patch(stub, `${signature} return ${result}; }`, name);
	}
	return source;
}
