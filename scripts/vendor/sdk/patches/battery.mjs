/**
 * Battery-save (SRAM) export/import: expose live SRAM read/write and metadata
 * on the core and play objects, flush on export, and clear stale auto-save
 * slot 9 on import so an older snapshot cannot overwrite the imported SRAM.
 */
export function batterySavePatches(engine) {
	const file = `${engine}.core.js`;
	const persistTimestampPatch = {
		description: 'record battery save timestamp on persist',
		file,
		find: `            await writable.close();
            lastSram = bytes;
            return true;`,
		replace: `            await writable.close();
            lastSram = bytes;
            lastSramAt = Date.now();
            return true;`,
	};
	if (engine === 'mgba') {
		return [
			{
				description: 'declare battery save timestamp',
				file,
				find: `    let lastSram = null;`,
				replace: `    let lastSram = null;\n    let lastSramAt = null;`,
			},
			{
				description: 'record battery save timestamp on restore',
				file,
				find: `            const bytes = new Uint8Array(await (await handle.getFile()).arrayBuffer());
            if (!bytes.length)
                return;
            lastSram = bytes;`,
				replace: `            const file = await handle.getFile();
            const bytes = new Uint8Array(await file.arrayBuffer());
            if (!bytes.length)
                return;
            lastSram = bytes;
            lastSramAt = file.lastModified || Date.now();`,
			},
			persistTimestampPatch,
			{
				description: 'expose sramInfo/exportSram/importSram on mgba core',
				file,
				find: `        persistSram,
        setFastForward:`,
				replace: `        persistSram,
        sramInfo: () => {
            const bytes = cloneSram();
            const size = bytes ? bytes.length : (lastSram ? lastSram.length : 0);
            return { supported: true, size, savedAt: lastSramAt };
        },
        exportSram: () => {
            const bytes = cloneSram();
            return bytes && bytes.length ? bytes : null;
        },
        async importSram(bytes) {
            const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
            if (!data.length)
                throw new Error('The selected battery save file is empty.');
            const ptr = heapAlloc(mod, data);
            mod._mgbawasm_sram_load(ptr, data.length);
            mod._free(ptr);
            lastSram = null;
            await persistSram();
            if (!lastSram) {
                lastSram = cloneSram() ?? data.slice();
                lastSramAt = Date.now();
            }
            this.reset();
        },
        setFastForward:`,
			},
		];
	}
	return [
		{
			description: 'remove late lastSram declaration before persistSram',
			file,
			find: `    let lastSram = null;\n`,
			replace: '',
		},
		{
			description: 'declare lastSram and timestamp before restoreSram',
			file,
			find: `    const restoreSram = async () => {`,
			replace: `    let lastSram = null;\n    let lastSramAt = null;\n    const restoreSram = async () => {`,
		},
		{
			description: 'record battery save timestamp on restore',
			file,
			find: `            const bytes = new Uint8Array(await (await handle.getFile()).arrayBuffer());
            if (bytes.length === sramSize) {
                mod.HEAPU8.set(bytes, mod._s9xwasm_sram_ptr());
                lastSram = bytes;
            }`,
			replace: `            const file = await handle.getFile();
            const bytes = new Uint8Array(await file.arrayBuffer());
            if (bytes.length === sramSize) {
                mod.HEAPU8.set(bytes, mod._s9xwasm_sram_ptr());
                lastSram = bytes;
                lastSramAt = file.lastModified || Date.now();
            }`,
		},
		persistTimestampPatch,
		{
			description: 'expose sramInfo/exportSram/importSram on snes9x core',
			file,
			find: `        persistSram,
        setFastForward:`,
			replace: `        persistSram,
        sramInfo: () => ({
            supported: sramSize > 0,
            size: sramSize,
            savedAt: lastSramAt,
        }),
        exportSram: () => {
            if (!sramSize)
                return null;
            const ptr = mod._s9xwasm_sram_ptr();
            return mod.HEAPU8.slice(ptr, ptr + sramSize);
        },
        async importSram(bytes) {
            if (!sramSize)
                throw new Error('This SNES cartridge does not have battery save memory.');
            const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
            if (data.length !== sramSize)
                throw new Error(\`Expected a \${sramSize}-byte battery save for this cartridge, got \${data.length} bytes.\`);
            mod.HEAPU8.set(data, mod._s9xwasm_sram_ptr());
            lastSram = null;
            await persistSram();
            if (!lastSram) {
                lastSram = data.slice();
                lastSramAt = Date.now();
            }
            reset();
        },
        setFastForward:`,
		},
	];
}

/** Expose battery-save export/import on the SDK play object. */
export function batterySaveSdkPatch(file) {
	const anchor = `    async flushSaves() {
        if (!this.#core || !this.#persist)
            return;
        if (await this.#core.persistSram())
            this.emit('saves', { files: ['sram.bin'] });
    }`;
	return {
		description: 'add play-level battery-save export/import',
		file,
		find: anchor,
		replace:
			anchor +
			`
    sramInfo() {
        return this.#core?.sramInfo?.() ?? null;
    }
    async exportBatterySave() {
        if (!this.#core)
            return null;
        const bytes = this.#core.exportSram?.() ?? null;
        if (bytes && this.#persist)
            await this.flushSaves();
        return bytes;
    }
    async importBatterySave(bytes) {
        const core = this.#requireCore();
        await core.importSram(bytes);
        await this.#forget([\`slot_\${AUTO_STATE_SLOT}.state\`, \`slot_\${AUTO_STATE_SLOT}.png\`, \`slot_\${AUTO_STATE_SLOT}.lock\`]);
        this.emit('saves', { files: ['sram.bin', \`slot_\${AUTO_STATE_SLOT}.state\`] });
    }`,
	};
}
