// Orca module augmentation at the plugin adapter boundary.
import type {
	OrcadeBeginOutput,
	OrcadeCommand,
	OrcadeControlAction,
	OrcadeScreenshotFolderChoice,
	OrcadeSessionSource,
	OrcadeSessionSystem,
	OrcadeState,
} from '../shared/protocol';

declare module 'orca' {
	interface PluginRequests {
		/** The worker's current session and agent state. */
		'orcade.state': { output: OrcadeState };
		/** A frame registers a running game with the worker; one live session per ROM hash. */
		'orcade.session.begin': {
			input: {
				sessionId: string;
				romHash: string;
				title: string;
				system: OrcadeSessionSystem;
				source?: OrcadeSessionSource;
			};
			output: OrcadeBeginOutput;
		};
		/** Ask the worker to stop the live session for a ROM hash (takeover). */
		'orcade.session.takeover': {
			input: { romHash: string };
			output: OrcadeState;
		};
		/** The panel reports pause/agent state and a heartbeat. */
		'orcade.session.update': {
			input: {
				sessionId: string;
				paused?: boolean;
				agentBlocked?: boolean;
			};
			output: OrcadeState & { sessionKnown: boolean };
		};
		'orcade.session.end': { input: { sessionId: string }; output: OrcadeState };
		/** Clear a session that failed to boot. */
		'orcade.session.fail': {
			input: { sessionId: string };
			output: OrcadeState;
		};
		/** Queue a status-bar or global-hotkey command for the active panel. */
		'orcade.control': {
			input: { sessionId: string; action: OrcadeControlAction };
			output: OrcadeState;
		};
		'orcade.commands.pending': {
			input: { sessionId: string };
			output: OrcadeCommand[];
		};
		'orcade.commands.ack': {
			input: { sessionId: string; id: string };
			output: null;
		};
		/** Write a screenshot PNG (base64) into the configured folder (default ~/Pictures/Orcade). */
		'orcade.screenshot.save': {
			input: { fileName: string; data: string; folder?: string };
			output: { savedPath: string | null; error?: string };
		};
		'orcade.screenshot.chooseFolder': { output: OrcadeScreenshotFolderChoice };
	}
	interface PluginPanelEvents {
		'orcade.state.changed': OrcadeState;
		'orcade.commands.changed': { sessionId: string };
	}
}
