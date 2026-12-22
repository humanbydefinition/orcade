// Orcade's worker entry: each activation owns a WorkerRuntime with the active
// session registry, command bus, agent tracker, screenshot helper, readiness
// gate, and Orca status bar / hotkey command.
import type { OrcaWorkerApi } from 'orca/worker';
import { registerWorkerHandlers } from './handlers';
import { WorkerRuntime } from './runtime';

export {
	findSessionConflict,
	isReclaimableConflict,
	SESSION_OWNER_RECLAIM_MS,
	SESSION_RECLAIM_MS,
	TAKEOVER_FORCE_EXPIRE_MS,
} from './session-registry';

let activeRuntime: WorkerRuntime | null = null;
let draining = Promise.resolve();

/**
 * Activate the Orcade worker plugin, registering panel handlers, commands,
 * agent status listeners, and periodic session and agent maintenance.
 *
 * @param orca Orca worker API instance provided by the host runtime.
 */
export async function activate(orca: OrcaWorkerApi): Promise<void> {
	const previous = deactivate();
	const runtime = new WorkerRuntime(orca);
	activeRuntime = runtime;
	await previous;
	if (activeRuntime !== runtime) return;
	try {
		registerWorkerHandlers(orca, runtime);
		await runtime.start();
	} catch (error) {
		if (activeRuntime === runtime) await deactivate();
		throw error;
	}
}

export default activate;

/** Stop this activation's maintenance timer and registrations, then flush pending writes. */
export async function deactivate(): Promise<void> {
	const runtime = activeRuntime;
	activeRuntime = null;
	if (runtime) draining = Promise.all([draining, runtime.deactivate()]).then(() => {});
	await draining;
}
