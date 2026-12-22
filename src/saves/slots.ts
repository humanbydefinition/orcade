// Named save-state slot conventions shared by the controller, UI, and engines.

/** Dedicated auto-save slot index. */
export const AUTO_SLOT = 9;

/** Alias for the auto-save slot index used by UI and engine code. */
export const AUTO_SAVE_SLOT = AUTO_SLOT;

/** User-facing manual save-state slot indices. */
export const MANUAL_SLOTS = [0, 1, 2, 3, 4, 5, 6, 7] as const;

/** All persisted save-state slot indices, including the auto-save slot. */
export const STATE_SLOTS = [...MANUAL_SLOTS, AUTO_SLOT] as const;

/** File name of the Nintendo DS auto-save state. */
export const AUTO_STATE_FILE = `slot_${AUTO_SLOT}.state`;

/** File name of the Nintendo DS auto-save thumbnail. */
export const AUTO_THUMBNAIL_FILE = `slot_${AUTO_SLOT}.png`;

/**
 * Build the state file name for a save-state slot.
 *
 * @param slot - Save-state slot index.
 * @returns File name inside the save namespace directory.
 */
export function slotStateFileName(slot: number): string {
	return `slot_${slot}.state`;
}

/**
 * Build the thumbnail file name for a save-state slot.
 *
 * @param slot - Save-state slot index.
 * @returns Thumbnail file name inside the save namespace directory.
 */
export function slotThumbnailFileName(slot: number): string {
	return `slot_${slot}.png`;
}

/**
 * Check whether a slot is the dedicated auto-save slot.
 *
 * @param slot - Save-state slot index.
 * @returns `true` for the auto-save slot.
 */
export function isAutoSlot(slot: number): boolean {
	return slot === AUTO_SLOT;
}
