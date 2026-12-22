// System-to-emulator factory.
import type { RomSystem } from '../shared/systems';
import { createMgbaEngine, createSnesEngine } from './sdk/adapter';
import type { EngineOptions, GameEngine } from './engine';

/**
 * Instantiate the emulator engine implementation matching the requested ROM system.
 *
 * @param system - Emulated console system (`'nds'`, `'nes'`, `'snes'`, `'gba'`, `'gb'`, or `'gbc'`).
 * @param target - Container element where the emulator mounts its canvas.
 * @param options - ROM payload, storage namespace, audio/display settings, and input bindings.
 * @returns Initialized emulator engine instance.
 */
export async function createEngine(
	system: RomSystem,
	target: HTMLElement,
	options: EngineOptions
): Promise<GameEngine> {
	if (system === 'nds') {
		const { MelonDsEngine } = await import('./melonds/engine');
		return new MelonDsEngine(target, options);
	}
	if (system === 'nes') {
		const { FceummEngine } = await import('./fceumm/engine');
		return new FceummEngine(target, options);
	}
	if (system === 'snes') return createSnesEngine(target, options);
	return createMgbaEngine(target, options);
}
