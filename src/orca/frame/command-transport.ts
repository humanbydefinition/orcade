// Orca frame RPC adapter for queued session commands.
import type { CommandTransport } from '../../session/command-poller';

/**
 * Create the Orca plugin transport used by a frame to drain queued commands.
 *
 * @returns Transport backed by Orca plugin request RPCs.
 */
export function createPluginCommandTransport(): CommandTransport {
	return {
		pending: (sessionId) => orca.plugin.request('orcade.commands.pending', { sessionId }),
		ack: (sessionId, id) => orca.plugin.request('orcade.commands.ack', { sessionId, id }),
	};
}
