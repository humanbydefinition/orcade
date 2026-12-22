import { batterySavePatches, batterySaveSdkPatch } from './battery.mjs';
import { multiKeyControlsPatches } from './controls.mjs';
import { fastForwardPatches, fastForwardSdkPatch } from './fast-forward.mjs';
import { rawStatePatch, stateSlotsPatch, strictStateRemovalPatches } from './states.mjs';

/** Standard Orcade patch set shared by the mGBA and Snes9x SDKs. */
export function standardCorePatches(engine) {
	const sdk = `${engine}.sdk.js`;
	return [
		stateSlotsPatch(sdk),
		...strictStateRemovalPatches(sdk),
		rawStatePatch(sdk, engine === 'mgba'),
		...fastForwardPatches(engine),
		fastForwardSdkPatch(sdk),
		...multiKeyControlsPatches(engine),
		...batterySavePatches(engine),
		batterySaveSdkPatch(sdk),
	];
}
