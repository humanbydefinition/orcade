// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createEngine } from '../../../../src/emulators/factory';
import '../../../setup/jsdom';

const readCore = vi.hoisted(() => vi.fn());
vi.mock('../../../../src/emulators/mgba/core-store', () => ({ readMgbaCore: readCore }));

const options = {
	rom: new ArrayBuffer(16),
	namespace: 'local.gba.test',
	volume: 0,
	gamepads: false,
	persist: false,
} as const;

describe('mGBA startup from an imported core', () => {
	beforeEach(() => {
		readCore.mockReset();
		vi.stubGlobal(
			'ResizeObserver',
			class {
				observe() {}
				disconnect() {}
			}
		);
	});

	it('rejects Game Boy startup with a missing core and cleans up the mounted canvas', async () => {
		readCore.mockRejectedValue(new Error('Open Settings → mGBA core.'));
		const target = document.createElement('main');
		const engine = await createEngine('gb', target, options);
		expect(readCore).not.toHaveBeenCalled();

		await expect(engine.start()).rejects.toThrow(/Settings → mGBA core/);
		expect(readCore).toHaveBeenCalledOnce();
		expect(target.querySelector('canvas')).toBeNull();
		await engine.destroy();
	});

	it('instantiates the supplied WASM without requesting a core URL', async () => {
		const bytes = Uint8Array.of(0, 97, 115, 109, 1, 0, 0, 0).buffer;
		readCore.mockResolvedValue(bytes);
		vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({} as CanvasRenderingContext2D);
		const appended = document.head.appendChild.bind(document.head);
		const scripts: string[] = [];
		vi.spyOn(document.head, 'appendChild').mockImplementation((element) => {
			if (element instanceof HTMLScriptElement) {
				scripts.push(element.src);
				queueMicrotask(() => element.dispatchEvent(new Event('load')));
			}
			return appended(element);
		});

		const receive = vi.fn();
		const createModule = vi.fn(({ instantiateWasm }) => {
			instantiateWasm({}, receive);
			throw new Error('Stopped before audio setup.');
		});
		vi.stubGlobal('createMgbaModule', createModule);
		const compile = vi.spyOn(WebAssembly, 'compile');
		const fetch = vi.fn();
		vi.stubGlobal('fetch', fetch);

		const target = document.createElement('main');
		const engine = await createEngine('gba', target, options);
		await expect(engine.start()).rejects.toThrow(/Stopped before audio setup/);
		expect(compile).toHaveBeenCalledOnce();
		expect(new Uint8Array(compile.mock.calls[0][0] as ArrayBuffer)).toEqual(new Uint8Array(bytes));
		expect(receive.mock.calls[0][0]).toBeInstanceOf(WebAssembly.Instance);
		expect(scripts).toEqual([expect.stringMatching(/\/vendor\/mgba\/mgba\.js$/)]);
		expect(fetch).not.toHaveBeenCalled();
		expect(target.querySelector('canvas')).toBeNull();
		await engine.destroy();
	});
});
