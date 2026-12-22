import { CORE_INSTALLATIONS, coreInstallationForSystem } from '../../../emulators/core-availability';
import { MGBA_CORE_RELEASE } from '../../../emulators/mgba/core-release';
import { importMgbaCore, removeMgbaCore } from '../../../emulators/mgba/core-store';
import { SNES_CORE_RELEASE } from '../../../emulators/snes/core-release';
import { importSnesCore, removeSnesCore } from '../../../emulators/snes/core-store';
import { MELONDS_CORE_RELEASE } from '../../../emulators/melonds/core-release';
import { importMelonDsCore, removeMelonDsCore } from '../../../emulators/melonds/core-store';
import type { RomSystem } from '../../../shared/systems';
import { FCEUMM_CORE_RELEASE } from '../../../emulators/fceumm/core-release';
import { importFceummCore, removeFceummCore } from '../../../emulators/fceumm/core-store';
import { FCEUMM_BUILD_PROMPT, MELONDS_BUILD_PROMPT, SNES9X_BUILD_PROMPT } from './core-build-prompts';
import { openCoresDialog, type CoreDialogConfig } from './core-dialog';

const CORE_DIALOG_CONFIGS: readonly CoreDialogConfig[] = [
	{
		...CORE_INSTALLATIONS.mgba,
		platform: 'Game Boy / GBC / GBA',
		description: 'Required to play Game Boy, GBC, and GBA games.',
		release: MGBA_CORE_RELEASE,
		importFile: importMgbaCore,
		remove: removeMgbaCore,
	},
	{
		...CORE_INSTALLATIONS.snes,
		platform: 'SNES',
		description: 'Required to play SNES games.',
		release: SNES_CORE_RELEASE,
		agentPrompt: SNES9X_BUILD_PROMPT,
		importFile: importSnesCore,
		remove: removeSnesCore,
	},
	{
		...CORE_INSTALLATIONS.melonds,
		platform: 'Nintendo DS',
		description: 'Required to play Nintendo DS games.',
		release: MELONDS_CORE_RELEASE,
		agentPrompt: MELONDS_BUILD_PROMPT,
		importFile: importMelonDsCore,
		remove: removeMelonDsCore,
	},
	{
		...CORE_INSTALLATIONS.fceumm,
		platform: 'NES / Famicom',
		description: 'Required to play NES and Famicom cartridge games.',
		release: FCEUMM_CORE_RELEASE,
		agentPrompt: FCEUMM_BUILD_PROMPT,
		importFile: importFceummCore,
		remove: removeFceummCore,
	},
];

/**
 * Open the Cores dialog, preselecting the core for the given system when provided.
 *
 * @param system Optional cartridge system whose core should be selected.
 */
export function openCoresDialogForSystem(system?: RomSystem | null): void {
	openCoresDialog(CORE_DIALOG_CONFIGS, {
		initialId: system ? coreInstallationForSystem(system).id : undefined,
	});
}
