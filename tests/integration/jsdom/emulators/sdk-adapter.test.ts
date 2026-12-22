// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { SdkEngine, type VendorPlay, type VendorSlot } from '../../../../src/emulators/sdk/adapter';
import '../../../setup/jsdom';

function createPlay(): VendorPlay & {
	events: string[];
	written: Record<string, unknown>;
	controls: Array<{ keys?: Record<string, unknown>; buttons?: Record<string, number> }>;
} {
	const events: string[] = [];
	const written: Record<string, unknown> = {};
	const controls: Array<{ keys?: Record<string, unknown>; buttons?: Record<string, number> }> = [];
	let pausedBy: string | null = null;
	const slots: VendorSlot[] = [];
	let png = new Blob(['png'], { type: 'image/png' });
	return {
		get pausedBy() {
			return pausedBy;
		},
		events,
		written,
		controls,
		pause(owner) {
			events.push(`pause:${owner}`);
			pausedBy = owner;
		},
		resume(owner) {
			events.push(`resume:${owner}`);
			if (pausedBy === owner) pausedBy = null;
		},
		async snapshot() {
			return png;
		},
		settings: {
			write(key, value) {
				written[key] = value;
				return undefined;
			},
		},
		setFastForward(multiplier) {
			events.push(`speed:${multiplier}`);
		},
		setControls(value) {
			controls.push(value as { keys?: Record<string, unknown>; buttons?: Record<string, number> });
			events.push('controls');
		},
		sramInfo() {
			return { supported: true, size: 4, savedAt: 7 };
		},
		async exportBatterySave() {
			return Uint8Array.of(1, 2, 3, 4);
		},
		async importBatterySave(bytes) {
			events.push(`battery:${bytes.length}`);
		},
		states: {
			async save(slot, options) {
				events.push(`save:${slot}:${options.thumbnail ? 'thumb' : 'none'}`);
				const existing = slots.findIndex((entry) => entry.slot === slot);
				const record: VendorSlot = { slot, savedAt: new Date(1000), thumbnail: options.thumbnail };
				if (existing >= 0) slots[existing] = record;
				else slots.push(record);
			},
			load(slot) {
				events.push(`load:${slot}`);
				return slot === 0;
			},
			async dump() {
				return Uint8Array.of(9);
			},
			async put(_slot, bytes) {
				return bytes.length === 1;
			},
			list() {
				return [...slots];
			},
			get(slot) {
				return slots.find((entry) => entry.slot === slot) ?? { slot, savedAt: null, thumbnail: null };
			},
			async remove(slot) {
				events.push(`remove:${slot}`);
				const index = slots.findIndex((entry) => entry.slot === slot);
				if (index >= 0) slots.splice(index, 1);
			},
		},
		async restart() {
			events.push('restart');
		},
		async destroy() {
			events.push('destroy');
			png = new Blob([]);
		},
	};
}

describe('SdkEngine adapter', () => {
	it('acquires the play handle on start and deduplicates concurrent starts', async () => {
		const play = createPlay();
		let launches = 0;
		const engine = new SdkEngine(
			async () => {
				launches += 1;
				return play;
			},
			{
				controls: { keys: { a: 'KeyX' }, buttons: { a: 0 } },
			}
		);
		expect(engine.pausedBy).toBeNull();
		expect(engine.list()).toEqual([]);
		expect(launches).toBe(0);
		await Promise.all([engine.start(), engine.start()]);
		expect(launches).toBe(1);
		expect(play.controls).toEqual([{ keys: { a: 'KeyX' }, buttons: { a: 0 } }]);

		engine.pause('user');
		expect(engine.pausedBy).toBe('user');
		engine.resume('user');
		expect(engine.pausedBy).toBeNull();
		await engine.save(0);
		engine.load(0);
		expect(await engine.exportState(0)).toEqual(Uint8Array.of(9));
		expect(await engine.importState(0, Uint8Array.of(4))).toBe(true);
		expect(await engine.importState(0, Uint8Array.of(4, 5))).toBe(false);
		expect(engine.batterySaveInfo()).toEqual({ supported: true, size: 4, savedAt: 7 });
		expect(await engine.exportBatterySave()).toEqual(Uint8Array.of(1, 2, 3, 4));
		await engine.importBatterySave(Uint8Array.of(1));
		engine.setFastForward(4);
		engine.setVolume(2);
		expect(play.written).toEqual({ volume: 1 });
		expect(engine.autoSlot()).toBeNull();
		expect(engine.list()).toEqual([
			expect.objectContaining({ slot: 0, savedAt: 1000, thumbnail: expect.any(Blob) }),
		]);
		await engine.remove(0);
		expect(play.events).toContain('remove:0');
		expect(engine.list()).toEqual([]);
		await engine.restart();
		await engine.destroy();
		expect(play.events).toContain('destroy');
	});

	it('waits for an in-flight start and destroys the late play handle when closed', async () => {
		const play = createPlay();
		let release!: (play: VendorPlay) => void;
		const engine = new SdkEngine(
			() =>
				new Promise<VendorPlay>((resolve) => {
					release = resolve;
				})
		);
		const start = engine.start();
		const destroy = engine.destroy();
		release(play);
		await expect(start).rejects.toThrow('The player closed.');
		await destroy;
		expect(play.events).toContain('destroy');
	});

	it('cleans up newly created play after a failed start', async () => {
		const play = createPlay();
		const sdk = {
			createPlay() {
				return play;
			},
			async start() {
				this.createPlay();
				throw new Error('boot failed');
			},
		};
		const { startWithCleanup } = await import('../../../../src/emulators/sdk/start');
		await expect(startWithCleanup(sdk)).rejects.toThrow('boot failed');
		expect(play.events).toContain('destroy');
	});
});
