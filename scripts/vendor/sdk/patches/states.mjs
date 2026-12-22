const RAW_STATE_LOAD = `            load: (slot) => {
                checkSlot(slot);
                const state = this.#files.get(name.state(slot));
                return state ? core.loadState(state.bytes) : false;
            },`;

/**
 * Add raw slot dump/put for save-state import/export. `put` loads the
 * payload into the running core first and writes the slot only on
 * success. For mGBA the payload is cut to the core state size first:
 * libretro states carry a savedata trailer after the core state, and
 * the mGBA core wrapper refuses any other length. Snes9x snapshots are
 * block streams and must keep their bytes whole.
 */
export function rawStatePatch(file, sliceToExpected) {
	const sizeLines = sliceToExpected
		? '                const expected = core.saveState().length;\n' +
			'                const data = bytes.length > expected ? new Uint8Array(bytes.subarray(0, expected)) : new Uint8Array(bytes);\n'
		: '                const data = new Uint8Array(bytes);\n';
	return {
		description: 'add raw save-state dump/put for import/export',
		file,
		find: RAW_STATE_LOAD,
		replace:
			`            dump: async (slot) => {
                checkSlot(slot);
                const state = this.#files.get(name.state(slot));
                return state ? new Uint8Array(state.bytes) : null;
            },
            put: async (slot, bytes) => {
                checkSlot(slot);
                refuseLocked(slot);
` +
			sizeLines +
			`                if (!core.loadState(data))
                    return false;
                await this.#write(name.state(slot), data);
                await this.#forget([name.png(slot)]);
                this.emit('saves', { files: [name.state(slot), name.png(slot)] });
                return true;
            },
` +
			RAW_STATE_LOAD,
	};
}

/** Raise manual save-state slots from 4 to 8 (the auto-save stays at slot 9). */
export function stateSlotsPatch(file) {
	return {
		description: 'raise save-state slots to 8',
		file,
		find: "/** The player's save-state slots: 0-3. */\nexport const STATE_SLOTS = 4;",
		replace: "/** The player's save-state slots: 0-7. */\nexport const STATE_SLOTS = 8;",
	};
}

/** Make explicit deletion report persistent storage failures. */
export function strictStateRemovalPatches(file) {
	return [
		{
			description: 'import strict save-state removal',
			file,
			find: "import { EnginePlayBase, EngineSDKBase, EventEmitter, } from '../sdk/engine-specs.js';",
			replace:
				"import { EnginePlayBase, EngineSDKBase, EventEmitter, } from '../sdk/engine-specs.js';\nimport { removeStoredState } from '../sdk/orcade-state-removal.js';",
		},
		{
			description: 'report save-state deletion failures',
			file,
			find: '                const names = [name.state(slot), name.png(slot)];\n                await this.#forget(names);',
			replace:
				'                const names = [name.state(slot), name.png(slot)];\n                await removeStoredState(this.#files, this.#storagePath, this.#persist, names[0], names[1]);',
		},
	];
}
