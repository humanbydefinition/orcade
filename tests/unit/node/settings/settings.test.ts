import { describe, expect, it } from 'vitest';
import manifest from '../../../../orca-plugin.json' with { type: 'json' };
import { DEFAULT_SETTINGS, decodeSettings, SettingsStore, type Settings } from '../../../../src/settings/settings';

describe('settings', () => {
	it('matches settings defaults and persisted names to the manifest', () => {
		const defaults = Object.fromEntries(
			manifest.contributes.settings.map(({ key, default: value }) => [key, value])
		);
		expect(decodeSettings(defaults)).toEqual(DEFAULT_SETTINGS);
		expect(Object.keys(DEFAULT_SETTINGS).sort()).toEqual(Object.keys(defaults).sort());
		expect(decodeSettings({ filterGba: 'lcd3x', filterGb: 'not-a-preset' })).toMatchObject({
			filterGba: 'lcd3x',
			filterGb: 'off',
		});
	});

	it('ignores a saved TV aspect preference when decoding an existing profile', () => {
		expect(decodeSettings({ aspect: '4:3', pixelPerfect: true })).toEqual({
			...DEFAULT_SETTINGS,
			pixelPerfect: true,
		});
	});

	it('keeps the local value and reports the failure on a failed host write', async () => {
		const failures: Array<[string, string]> = [];
		let latest = { ...DEFAULT_SETTINGS };
		const store = new SettingsStore(
			latest,
			async () => latest,
			async () => {
				throw new Error('host unavailable');
			},
			(settings) => {
				latest = settings;
			},
			(key, error) => {
				failures.push([key, error instanceof Error ? error.message : String(error)]);
			}
		);
		await store.set('volume', 0.3);
		expect(latest.volume).toBe(0.3);
		expect(failures).toEqual([['volume', 'host unavailable']]);
	});

	it('ignores local echoes and applies external changes once', async () => {
		let host = { ...DEFAULT_SETTINGS };
		const changes: Array<{ keys: (keyof Settings)[]; external: boolean }> = [];
		const store = new SettingsStore(
			host,
			async () => ({ ...host }),
			async (key, value) => {
				host = { ...host, [key]: value };
			},
			(_settings, keys, external) => changes.push({ keys, external })
		);
		await store.set('volume', 0.5);
		await store.refresh();
		expect(changes).toEqual([{ keys: ['volume'], external: false }]);
		host = { ...host, onePerGame: true };
		await store.refresh();
		await store.refresh();
		expect(changes[1]).toEqual({ keys: ['onePerGame'], external: true });
		expect(changes).toHaveLength(2);
	});

	it('keeps rapid writes ordered and preserves pending local values across host echoes', async () => {
		let release!: () => void;
		const firstWrite = new Promise<void>((resolve) => {
			release = resolve;
		});
		const writes: number[] = [];
		let host = { ...DEFAULT_SETTINGS };
		let latest = host;
		const store = new SettingsStore(
			host,
			async () => ({ ...host }),
			async (_key, value) => {
				writes.push(value as number);
				if (writes.length === 1) await firstWrite;
				host = { ...host, volume: value as number };
			},
			(settings) => {
				latest = settings;
			}
		);
		const first = store.set('volume', 0.4);
		const second = store.set('volume', 0.2);
		await store.refresh();
		expect(latest.volume).toBe(0.2);
		release();
		await Promise.all([first, second]);
		await store.refresh();
		expect(writes).toEqual([0.4, 0.2]);
		expect(latest.volume).toBe(0.2);
	});

	it('prevents a stale host read from undoing a local edit', async () => {
		let finishRead!: (value: Settings) => void;
		let latest = { ...DEFAULT_SETTINGS };
		const store = new SettingsStore(
			latest,
			() =>
				new Promise((resolve) => {
					finishRead = resolve;
				}),
			async () => {},
			(settings) => {
				latest = settings;
			}
		);
		const refresh = store.refresh();
		await store.set('autoResume', true);
		finishRead({ ...DEFAULT_SETTINGS, onePerGame: true });
		await refresh;
		expect(latest.autoResume).toBe(true);
		expect(latest.onePerGame).toBe(true);
	});

	it('keeps a pending write authoritative when an older read finishes after it', async () => {
		let finishRead!: (value: Settings) => void;
		let finishWrite!: () => void;
		const writing = new Promise<void>((resolve) => {
			finishWrite = resolve;
		});
		let latest = { ...DEFAULT_SETTINGS };
		const store = new SettingsStore(
			latest,
			() =>
				new Promise((resolve) => {
					finishRead = resolve;
				}),
			async () => writing,
			(settings) => {
				latest = settings;
			}
		);
		const write = store.set('volume', 0.3);
		const refresh = store.refresh();
		finishWrite();
		await write;
		finishRead({ ...DEFAULT_SETTINGS });
		await refresh;
		expect(latest.volume).toBe(0.3);
	});
});
