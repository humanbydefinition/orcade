const unsupportedChips = { 1: 'DSP1', 3: 'DSP3', 10: 'ST010' };

export function loadSnesCartridge(mod, romPtr, romSize) {
	if (mod._s9xwasm_load_rom(romPtr, romSize)) return;
	const chip = unsupportedChips[mod._orcade_unsupported_chip()];
	if (chip) throw new Error(`This game requires ${chip} chip data and cannot run in Orcade.`);
	throw new Error('Snes9x could not load this cartridge image.');
}
