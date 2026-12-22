// Orca frame settings host adapter.
import { decodeSettings, type Settings } from '../../settings/settings';

/**
 * Read raw plugin settings from Orca and decode them into a normalized settings object.
 *
 * @returns Decoded settings with defaults applied for missing or invalid values.
 */
export async function readSettings(): Promise<Settings> {
	const raw = await orca.settings.get();
	return decodeSettings(raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {});
}

/**
 * Persist one setting value through the Orca settings host API.
 *
 * @param key Setting key to write.
 * @param value New setting value.
 */
export async function writeSetting(key: keyof Settings, value: Settings[keyof Settings]): Promise<void> {
	await orca.settings.set(key, value as never);
}
