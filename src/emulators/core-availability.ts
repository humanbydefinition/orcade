import { SYSTEMS, type RomSystem } from '../shared/systems';
import type { CoreStatus } from './core-store';
import { getFceummCoreStatus } from './fceumm/core-store';
import { getMelonDsCoreStatus } from './melonds/core-store';
import { getMgbaCoreStatus } from './mgba/core-store';
import { getSnesCoreStatus } from './snes/core-store';

/** Availability of one local emulator core, including lookup failures. */
export type CoreAvailability = CoreStatus | 'unavailable';

/** Number of installed local emulator cores out of the configured total. */
export type CoreInstallSummary = {
	installed: number;
	total: number;
	unavailable: number;
};

/** Names and status lookups for the local cores. */
export const CORE_INSTALLATIONS = {
	mgba: { id: 'mgba', name: 'mGBA', status: getMgbaCoreStatus },
	snes: { id: 'snes', name: 'Snes9x', status: getSnesCoreStatus },
	melonds: { id: 'melonds', name: 'melonDS', status: getMelonDsCoreStatus },
	fceumm: { id: 'fceumm', name: 'FCEUmm', status: getFceummCoreStatus },
} as const;

/**
 * Resolve the core that runs a cartridge system.
 *
 * @param system Cartridge console system.
 * @returns The core ID, name, and status lookup for this system.
 */
export function coreInstallationForSystem(system: RomSystem) {
	return CORE_INSTALLATIONS[(SYSTEMS[system] ?? SYSTEMS.gba).core];
}

/**
 * Check whether the local core for a cartridge is ready.
 *
 * @param system Cartridge console system.
 * @returns Core status, or unavailable when storage cannot be read.
 */
export async function checkCoreAvailability(system: RomSystem): Promise<CoreAvailability> {
	try {
		return await coreInstallationForSystem(system).status();
	} catch {
		return 'unavailable';
	}
}

/**
 * Count installed and unavailable cores across the supported systems.
 *
 * @returns Installed count, total core count, and unavailable count.
 */
export async function getCoreInstallSummary(): Promise<CoreInstallSummary> {
	const statuses = await Promise.all(
		Object.values(CORE_INSTALLATIONS).map(async ({ status }) => {
			try {
				return await status();
			} catch {
				return 'unavailable';
			}
		})
	);
	return {
		installed: statuses.filter((status) => status === 'installed').length,
		unavailable: statuses.filter((status) => status === 'unavailable').length,
		total: statuses.length,
	};
}
