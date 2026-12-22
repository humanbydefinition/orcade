import { FCEUMM_CORE_RELEASE } from '../../../src/emulators/fceumm/core-release.ts';
import { MELONDS_CORE_RELEASE } from '../../../src/emulators/melonds/core-release.ts';
import { SNES_CORE_RELEASE } from '../../../src/emulators/snes/core-release.ts';

export const coreFixtureDirectory = '.orca/core-builds/fixtures';

export const coreFixtures = {
	snes9x: { release: SNES_CORE_RELEASE, fileName: SNES_CORE_RELEASE.wasmFileName },
	melonds: { release: MELONDS_CORE_RELEASE, fileName: MELONDS_CORE_RELEASE.fileName },
	fceumm: { release: FCEUMM_CORE_RELEASE, fileName: FCEUMM_CORE_RELEASE.fileName },
} as const;
