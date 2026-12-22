// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createEngine } from '../../../../src/emulators/factory';
import '../../../setup/jsdom';

const readCore = vi.hoisted(() => vi.fn());
vi.mock('../../../../src/emulators/snes/core-store', () => ({ readSnesCore: readCore }));

const options = {
	rom: new ArrayBuffer(16),
	namespace: 'local.snes.test',
	volume: 0,
	gamepads: false,
	persist: false,
} as const;

describe('Snes9x startup from an imported core', () => {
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

	it('rejects SNES startup with a missing core and cleans up the mounted canvas', async () => {
		readCore.mockRejectedValue(
			new Error('The Snes9x core is required to play this game. Open Settings → Snes9x core to import it.')
		);
		const target = document.createElement('main');
		const engine = await createEngine('snes', target, options);
		expect(readCore).not.toHaveBeenCalled();

		await expect(engine.start()).rejects.toThrow(/Settings → Snes9x core/);
		expect(readCore).toHaveBeenCalledOnce();
		expect(target.querySelector('canvas')).toBeNull();
		await engine.destroy();
	});

	it('compiles the supplied WASM before audio and never requests a core URL', async () => {
		const bytes = Uint8Array.of(0, 97, 115, 109, 1, 0, 0, 0).buffer;
		readCore.mockResolvedValue(bytes);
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
		type Instantiate = (
			imports: WebAssembly.Imports,
			receiveInstance: (instance: WebAssembly.Instance, module?: WebAssembly.Module) => void
		) => unknown;
		const createModule = vi.fn(({ instantiateWasm }: { instantiateWasm: Instantiate }) => {
			instantiateWasm({}, receive);
			throw new Error('Stopped before audio setup.');
		});
		vi.stubGlobal('createSnes9xModule', createModule);
		const compile = vi.spyOn(WebAssembly, 'compile');
		const fetch = vi.fn();
		vi.stubGlobal('fetch', fetch);
		vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({} as CanvasRenderingContext2D);

		const target = document.createElement('main');
		const engine = await createEngine('snes', target, options);
		await expect(engine.start()).rejects.toThrow(/Stopped before audio setup/);
		expect(compile).toHaveBeenCalledOnce();
		expect(new Uint8Array(compile.mock.calls[0][0] as ArrayBuffer)).toEqual(new Uint8Array(bytes));
		expect(receive.mock.calls[0][0]).toBeInstanceOf(WebAssembly.Instance);
		expect(scripts).toEqual([expect.stringMatching(/\/vendor\/snes9x\/snes9x\.js$/)]);
		expect(fetch).not.toHaveBeenCalled();
		expect(readCore).toHaveBeenCalledOnce();
		expect(target.querySelector('canvas')).toBeNull();
		await engine.destroy();
	});
});
