import { isFilterPresetId } from '../display/presets';
import type { RegionPriority } from '../library/dat/types';

/** Normalized user preferences controlling emulation, display, audio, and library behavior. */
export type Settings = {
	autoPause: boolean;
	autoResume: boolean;
	autoSave: boolean;
	autoLoad: boolean;
	volume: number;
	gamepads: boolean;
	fastForward: '1' | '2' | '4';
	muteWhenFastForward: boolean;
	screenshotFolder: string;
	pixelPerfect: boolean;
	onePerGame: boolean;
	regionOrder: RegionPriority;
	filterGba: string;
	filterGb: string;
	filterGbc: string;
	filterSnes: string;
	filterNds: string;
	filterNes: string;
};

/** Default Orcade settings applied when preferences are unset or invalid. */
export const DEFAULT_SETTINGS: Settings = {
	autoPause: true,
	autoResume: false,
	autoSave: true,
	autoLoad: true,
	volume: 0.1,
	gamepads: true,
	fastForward: '1',
	muteWhenFastForward: true,
	screenshotFolder: '',
	pixelPerfect: false,
	onePerGame: false,
	regionOrder: 'us-eu-jp',
	filterGba: 'off',
	filterGb: 'off',
	filterGbc: 'off',
	filterSnes: 'off',
	filterNds: 'off',
	filterNes: 'off',
};

function filterId(raw: Record<string, unknown>, key: string): string {
	const value = raw[key];
	return isFilterPresetId(value) ? value : 'off';
}

/**
 * Decode an untrusted settings record into a validated {@link Settings} object,
 * clamping numeric values and falling back to defaults for invalid fields.
 *
 * @param raw - Raw settings key-value map read from storage or host configuration.
 * @returns Validated settings object.
 */
export function decodeSettings(raw: Record<string, unknown>): Settings {
	return {
		autoPause: raw.autoPause !== false,
		autoResume: raw.autoResume === true,
		autoSave: raw.autoSave !== false,
		autoLoad: raw.autoLoad !== false,
		volume:
			typeof raw.volume === 'number' && Number.isFinite(raw.volume) ? Math.max(0, Math.min(1, raw.volume)) : 0.1,
		gamepads: raw.gamepads !== false,
		fastForward: raw.fastForward === '2' || raw.fastForward === '4' ? raw.fastForward : '1',
		muteWhenFastForward: raw.muteWhenFastForward !== false,
		screenshotFolder: typeof raw.screenshotFolder === 'string' ? raw.screenshotFolder : '',
		pixelPerfect: raw.pixelPerfect === true,
		onePerGame: raw.onePerGame === true,
		regionOrder: raw.regionOrder === 'eu-us-jp' || raw.regionOrder === 'jp-us-eu' ? raw.regionOrder : 'us-eu-jp',
		filterGba: filterId(raw, 'filterGba'),
		filterGb: filterId(raw, 'filterGb'),
		filterGbc: filterId(raw, 'filterGbc'),
		filterSnes: filterId(raw, 'filterSnes'),
		filterNds: filterId(raw, 'filterNds'),
		filterNes: filterId(raw, 'filterNes'),
	};
}

type SettingKey = keyof Settings;

/** Serializes writes per key and filters host echoes without losing newer edits. */
export class SettingsStore {
	private current: Settings;
	private versions = new Map<SettingKey, number>();
	private readSequence = 0;
	private pending = new Map<SettingKey, Promise<void>>();

	constructor(
		initial: Settings,
		private readonly read: () => Promise<Settings>,
		private readonly write: (key: string, value: Settings[SettingKey]) => Promise<void>,
		private readonly changed: (settings: Settings, keys: SettingKey[], external: boolean) => void,
		private readonly failed?: (key: SettingKey, error: unknown) => void
	) {
		this.current = initial;
	}

	/**
	 * Optimistically update a setting locally and serialize its persistence write per key.
	 *
	 * @param key - Setting key to update.
	 * @param value - New value to store for the setting.
	 */
	async set<K extends SettingKey>(key: K, value: Settings[K]): Promise<void> {
		this.versions.set(key, (this.versions.get(key) ?? 0) + 1);
		this.replace({ ...this.current, [key]: value }, false);
		const previous = this.pending.get(key);
		const write = (previous ?? Promise.resolve())
			.then(() => this.write(key, value))
			.catch((error: unknown) => {
				// The local setting remains active if the host cannot persist it.
				this.failed?.(key, error);
			});
		this.pending.set(key, write);
		await write;
		if (this.pending.get(key) === write) this.pending.delete(key);
	}

	/** Reload settings from the host while preserving keys with newer or in-flight local edits. */
	async refresh(): Promise<void> {
		const sequence = ++this.readSequence;
		const versions = new Map(this.versions);
		const pending = new Set(this.pending.keys());
		const snapshot = await this.read();
		if (sequence !== this.readSequence) return;
		for (const key of Object.keys(snapshot) as SettingKey[]) {
			if (pending.has(key) || this.pending.has(key) || this.versions.get(key) !== versions.get(key)) {
				// Preserve edits made during the read, while accepting other changes.
				Object.assign(snapshot, { [key]: this.current[key] });
			}
		}
		this.replace(snapshot, true);
	}

	private replace(next: Settings, external: boolean): void {
		const keys = (Object.keys(next) as SettingKey[]).filter((key) => next[key] !== this.current[key]);
		if (!keys.length) return;
		this.current = next;
		this.changed(next, keys, external);
	}
}
