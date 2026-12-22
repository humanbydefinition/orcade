// The one-live-session-per-ROM takeover prompt, shared by both frames.
import type { OrcadeSessionConflict, OrcadeSessionSource } from '../../shared/protocol';
import { openConfirm } from '../../ui/dialog';

/**
 * Return the human-readable location label for a session source.
 *
 * @param source Session host location (`editor` or `panel`).
 * @returns Phrase describing where the session is running.
 */
export function sessionSourceLabel(source: OrcadeSessionSource): string {
	return source === 'editor' ? 'an editor tab' : 'the sidebar panel';
}

/**
 * Ask before stopping the live session for a ROM so this frame can take over.
 * The outgoing session auto-saves before it ends, so no progress is lost.
 *
 * @param conflict Active session conflict reported by the host.
 * @param here Frame source requesting playback takeover.
 * @returns Whether the user confirmed stopping the other session.
 */
export async function confirmSessionTakeover(
	conflict: OrcadeSessionConflict,
	here: OrcadeSessionSource
): Promise<boolean> {
	const destination = here === 'editor' ? 'this tab' : 'the sidebar panel';
	return openConfirm({
		title: 'Already playing',
		description:
			`“${conflict.title}” is already playing in ${sessionSourceLabel(conflict.source)}. ` +
			`Stop it and play it in ${destination} instead? It auto-saves first.`,
		confirmLabel: 'Stop and play here',
	});
}
