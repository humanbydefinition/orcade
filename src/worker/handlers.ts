// Panel request, command, and event registrations for one worker runtime.
// Every request waits for hydration so persisted leases and commands are
// visible before any frame can act on them.
import type { OrcaWorkerApi } from 'orca/worker';
import { messageOf } from '../shared/message';
import type { OrcadeBeginOutput } from '../shared/protocol';
import type { WorkerRuntime } from './runtime';
import { chooseScreenshotFolder, saveScreenshot } from './screenshots';

/**
 * Register panel request handlers, the global toggle command, and agent status
 * events, gating each entry on the runtime's readiness and adopting every
 * registration for disposal with the activation.
 *
 * @param orca Orca worker API instance provided by the host runtime.
 * @param runtime Activation that owns the handlers and hydrated state.
 */
export function registerWorkerHandlers(orca: OrcaWorkerApi, runtime: WorkerRuntime): void {
	const { commands, registry, agents } = runtime;

	runtime.own(
		orca.panels.handle('orcade.state', async () => {
			await runtime.whenReady();
			return runtime.snapshot();
		})
	);

	runtime.own(
		orca.panels.handle('orcade.session.begin', async (input, context): Promise<OrcadeBeginOutput> => {
			await runtime.whenReady();
			const result = await registry.begin(input, context.panel.id);
			return { ...runtime.snapshot(), ...result };
		})
	);

	runtime.own(
		orca.panels.handle('orcade.session.takeover', async ({ romHash }) => {
			await runtime.whenReady();
			await registry.takeover(romHash);
			return runtime.snapshot();
		})
	);

	runtime.own(
		orca.panels.handle('orcade.session.update', async (input) => {
			await runtime.whenReady();
			const result = await registry.update(input);
			return { ...runtime.snapshot(), ...result };
		})
	);

	runtime.own(
		orca.panels.handle('orcade.session.end', async ({ sessionId }) => {
			await runtime.whenReady();
			await registry.end(sessionId);
			return runtime.snapshot();
		})
	);

	runtime.own(
		orca.panels.handle('orcade.session.fail', async ({ sessionId }) => {
			await runtime.whenReady();
			await registry.fail(sessionId);
			return runtime.snapshot();
		})
	);

	runtime.own(
		orca.panels.handle('orcade.control', async ({ sessionId, action }) => {
			await runtime.whenReady();
			await commands.enqueue(sessionId, action);
			return runtime.snapshot();
		})
	);

	runtime.own(
		orca.panels.handle('orcade.commands.pending', async ({ sessionId }) => {
			await runtime.whenReady();
			return commands.pending(sessionId);
		})
	);

	runtime.own(
		orca.panels.handle('orcade.commands.ack', async ({ sessionId, id }) => {
			await runtime.whenReady();
			await commands.ack(sessionId, id);
			return null;
		})
	);

	runtime.own(
		orca.panels.handle('orcade.screenshot.save', async ({ fileName, data, folder }) => {
			await runtime.whenReady();
			return saveScreenshot(fileName, data, folder);
		})
	);

	runtime.own(
		orca.panels.handle('orcade.screenshot.chooseFolder', async () => {
			await runtime.whenReady();
			return chooseScreenshotFolder();
		})
	);

	runtime.own(
		orca.commands.register('orcade.toggle', async () => {
			await runtime.whenReady();
			const active = registry.latest();
			if (!active) {
				void orca.host
					.call('notifications.show', {
						title: 'Orcade',
						body: 'Open Orcade in the right sidebar to start a game.',
					})
					.catch(() => {});
				return runtime.snapshot();
			}
			await commands.enqueue(active.sessionId, 'toggle');
			return runtime.snapshot();
		})
	);

	runtime.own(
		orca.events.on('agent.status.changed', (event) => {
			void runtime
				.whenReady()
				.then(() => agents.handleEvent(event))
				.catch((error) => {
					if (!runtime.isDisposed) void orca.log?.(`agent event failed: ${messageOf(error)}`);
				});
		})
	);
}
