// @vitest-environment jsdom
// @ts-expect-error Node builtins are available when tests run in Node.
import { createRequire } from 'node:module';
import { describe, expect, it, vi } from 'vitest';
import { startWithCleanup } from '../../../../../src/emulators/sdk/start';
import '../../../../setup/jsdom';

// The vendored SDKs reference source maps that their packages do not ship.
const requireSdk = createRequire(import.meta.url);
const { default: MgbaSDK } = requireSdk('../../../../../vendor/mgba/mgba.sdk.js');
const { default: Snes9xSDK } = requireSdk('../../../../../vendor/snes9x/snes9x.sdk.js');

describe('startWithCleanup', () => {
	it('destroys a mounted SDK player when boot rejects', async () => {
		let destroyed = 0;
		const failure = new Error('boot failed');
		const sdk = {
			createPlay() {
				return {
					async destroy() {
						destroyed += 1;
					},
				};
			},
			async start() {
				this.createPlay();
				throw failure;
			},
		};
		const original = sdk.createPlay;
		await expect(startWithCleanup(sdk)).rejects.toThrow(/boot failed/);
		expect(destroyed).toBe(1);
		expect(sdk.createPlay).toBe(original);
	});

	it('keeps a successfully started SDK player alive', async () => {
		let destroyed = 0;
		const sdk = {
			createPlay() {
				return {
					async destroy() {
						destroyed += 1;
					},
				};
			},
			async start() {
				return this.createPlay();
			},
		};
		const play = await startWithCleanup(sdk);
		expect(destroyed).toBe(0);
		await play.destroy();
		expect(destroyed).toBe(1);
	});

	it('both bundled SDKs remove their canvas after a rejected boot', async () => {
		vi.stubGlobal(
			'ResizeObserver',
			class {
				observe() {}
				disconnect() {}
			}
		);
		const target = document.createElement('div');
		target.id = 'target';
		document.body.appendChild(target);

		for (const SDK of [MgbaSDK, Snes9xSDK]) {
			const sdk = new SDK().assets({ rom: null }).storage({ persist: null }).mount(target);
			await expect(startWithCleanup(sdk)).rejects.toThrow(/no ROM/);
			expect(target.querySelector('canvas')).toBeNull();
		}
	});
});
