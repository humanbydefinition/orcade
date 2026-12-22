// Applies decoded settings changes to the running frame without owning storage.
import { filterSettingKeyForSystem } from '../../settings/filter-keys';
import type { Settings } from '../../settings/settings';
import type { SessionController } from '../../session/controller';
import type { RomSystem } from '../../shared/systems';
import type { PlayerChrome } from '../ui/chrome';
import type { UtilityWidgetHandle } from '../ui/dock/utility-widget';
import { showToast } from '../../ui/toast';

/** Collaborators needed to apply a settings change to the active frame. */
export type FrameSettingsBindingsOptions = {
	lifecycle: { readonly disposed: boolean };
	getActiveSystem: () => RomSystem | null;
	getController: () => SessionController | null;
	getChrome: () => Pick<PlayerChrome, 'effectiveVolume' | 'syncVolumeControls'>;
	getUtilityWidget: () => UtilityWidgetHandle | null;
	onScheduleStage: () => void;
	onSettingsApplied?: (next: Settings, keys: (keyof Settings)[], external: boolean) => void;
};

/**
 * Apply a validated settings snapshot to the active controller, chrome, dock,
 * and host callbacks.
 *
 * @param settings New settings snapshot.
 * @param keys Keys that changed in this transition.
 * @param external Whether the change originated from the host or another frame.
 * @param options Frame collaborators used for side effects.
 */
export function applyFrameSettings(
	settings: Settings,
	keys: (keyof Settings)[],
	external: boolean,
	options: FrameSettingsBindingsOptions
): void {
	const { lifecycle } = options;
	if (external) options.getUtilityWidget()?.syncSettings();
	const controller = options.getController();
	if (keys.some((key) => key === 'autoPause' || key === 'autoResume' || key === 'autoSave')) {
		controller?.updateOptions({
			autoPause: settings.autoPause,
			autoResume: settings.autoResume,
			autoSave: settings.autoSave,
		});
	}
	if (keys.includes('volume')) {
		controller?.setVolume(options.getChrome().effectiveVolume());
		options.getChrome().syncVolumeControls();
	}
	if (keys.includes('pixelPerfect')) options.onScheduleStage();
	if (keys.includes('fastForward')) {
		controller?.setFastForward(Number(settings.fastForward));
		controller?.setVolume(options.getChrome().effectiveVolume());
	}
	if (keys.includes('muteWhenFastForward')) controller?.setVolume(options.getChrome().effectiveVolume());
	if (keys.some((key) => key.startsWith('filter'))) {
		const system = options.getActiveSystem();
		if (system && controller) {
			const filterId = settings[filterSettingKeyForSystem(system)];
			void controller.setDisplayFilter(filterId).then((applied) => {
				if (!applied && !lifecycle.disposed && options.getController() === controller) {
					showToast('The display filter could not be applied.', { tone: 'error' });
				}
			});
		}
	}
	options.onSettingsApplied?.(settings, keys, external);
}
