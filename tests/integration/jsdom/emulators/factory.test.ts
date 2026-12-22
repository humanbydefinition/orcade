// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import '../../../setup/jsdom';

describe('emulator factory', () => {
	it('routes nds through the lazy melonDS engine module', async () => {
		const { createEngine } = await import('../../../../src/emulators/factory');
		const target = document.createElement('div');
		const context = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
		vi.stubGlobal(
			'Worker',
			class {
				onmessage = null;
				onerror = null;
				onmessageerror = null;
				postMessage() {}
				terminate() {}
			}
		);
		await expect(
			createEngine('nds', target, {
				rom: new ArrayBuffer(16),
				namespace: 'gba.test',
				volume: 0,
				gamepads: false,
				persist: false,
			})
		).rejects.toThrow('2D canvas');
		expect(context).toHaveBeenCalled();
	});

	it('routes nes through the lazy FCEUmm engine module', async () => {
		const { createEngine } = await import('../../../../src/emulators/factory');
		const target = document.createElement('div');
		const context = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
		vi.stubGlobal(
			'Worker',
			class {
				onmessage = null;
				onerror = null;
				onmessageerror = null;
				postMessage() {}
				terminate() {}
			}
		);
		await expect(
			createEngine('nes', target, {
				rom: new ArrayBuffer(16),
				namespace: 'nes.test',
				volume: 0,
				gamepads: false,
				persist: false,
			})
		).rejects.toThrow('2D canvas');
		expect(context).toHaveBeenCalled();
	});
});
