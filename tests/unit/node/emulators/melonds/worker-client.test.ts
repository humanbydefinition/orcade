import { describe, expect, it, vi } from 'vitest';
import { MelonDsWorkerClient } from '../../../../../src/emulators/melonds/worker-client';
import type { MelonDsWorkerLike } from '../../../../../src/emulators/melonds/protocol';

function createWorker() {
	const posted: Array<{ message: Record<string, unknown>; transfer: Transferable[] }> = [];
	const worker: MelonDsWorkerLike & { posted: typeof posted; terminated: number } = {
		posted,
		terminated: 0,
		onmessage: null,
		onerror: null,
		onmessageerror: null,
		postMessage(message, transfer = []) {
			posted.push({ message: message as Record<string, unknown>, transfer });
		},
		terminate() {
			worker.terminated += 1;
		},
	};
	return worker;
}

describe('MelonDsWorkerClient', () => {
	it('routes result, error, frame, and battery messages', async () => {
		const worker = createWorker();
		const frames: number[] = [];
		let dirty = 0;
		const client = new MelonDsWorkerClient({
			createWorker: () => worker,
			onFrame: (pixels) => frames.push(pixels[0]),
			onBatteryDirty: () => {
				dirty += 1;
			},
		});
		const request = client.request<number>('boot', { rom: new ArrayBuffer(4) });
		const { message } = worker.posted[0];
		expect(message.type).toBe('boot');
		worker.onmessage?.({ data: { type: 'result', id: message.id, value: 42 } } as never);
		await expect(request).resolves.toBe(42);

		const failing = client.request('save');
		const failId = worker.posted[1].message.id;
		worker.onmessage?.({ data: { type: 'error', id: failId, message: 'save failed' } } as never);
		await expect(failing).rejects.toThrow('save failed');

		const pixels = new Uint8ClampedArray([7, 0, 0, 255]);
		worker.onmessage?.({ data: { type: 'frame', pixels } } as never);
		worker.onmessage?.({ data: { type: 'batteryDirty' } } as never);
		expect(frames).toEqual([7]);
		expect(dirty).toBe(1);

		client.post('playback', { running: true });
		expect(worker.posted.at(-1)?.message).toEqual({ type: 'playback', running: true });
	});

	it('sends typed boot requests with the verified core buffer in the transfer list', async () => {
		const worker = createWorker();
		const client = new MelonDsWorkerClient({ createWorker: () => worker });
		const core = new ArrayBuffer(8);
		const rom = new ArrayBuffer(4);
		const battery = new Uint8Array([5, 6, 7]);
		const request = client.boot({ core, rom, battery });
		const posted = worker.posted[0];
		expect(posted.message).toMatchObject({ type: 'boot', core, rom, battery });
		expect(posted.transfer).toEqual([core, rom]);
		expect(posted.transfer).not.toContain(battery);

		const blob = new Blob([new Uint8Array(4)]);
		const blobRequest = client.boot({ core: new ArrayBuffer(2), rom: blob, battery: null });
		const blobPosted = worker.posted[1];
		expect(blobPosted.message).toMatchObject({ type: 'boot', rom: blob, battery: null });
		expect(blobPosted.transfer).toEqual([blobPosted.message.core]);
		expect(blobPosted.transfer).toHaveLength(1);

		const id = posted.message.id;
		worker.onmessage?.({ data: { type: 'result', id, value: 512 } } as never);
		await expect(request).resolves.toBe(512);
		const blobId = blobPosted.message.id;
		worker.onmessage?.({ data: { type: 'result', id: blobId, value: 512 } } as never);
		await expect(blobRequest).resolves.toBe(512);
	});

	it('fails pending requests and reports one fatal timeout', async () => {
		vi.useFakeTimers();
		const worker = createWorker();
		const failures: string[] = [];
		const client = new MelonDsWorkerClient({
			createWorker: () => worker,
			requestTimeoutMs: 25,
			onFailure: (error) => failures.push(error.message),
		});
		const first = expect(client.request('boot')).rejects.toThrow('Nintendo DS timed out during boot.');
		const second = expect(client.request('battery')).rejects.toThrow('Nintendo DS timed out during boot.');
		await vi.advanceTimersByTimeAsync(25);
		await first;
		await second;
		expect(failures).toEqual(['Nintendo DS timed out during boot.']);
		expect(client.error?.message).toContain('timed out');
		await expect(client.request('save')).rejects.toThrow(/timed out/);
	});

	it('rejects pending requests and terminates the worker on close', async () => {
		const worker = createWorker();
		const client = new MelonDsWorkerClient({ createWorker: () => worker });
		const pending = client.request('boot');
		client.terminate(new Error('closed by test'));
		await expect(pending).rejects.toThrow('closed by test');
		expect(worker.terminated).toBe(1);
		expect(client.isTerminated).toBe(true);
		client.post('playback', { running: false });
		await expect(client.request('save')).rejects.toThrow('The Nintendo DS player closed.');
		expect(worker.posted).toHaveLength(1);
	});

	it('turns worker and decode errors into fatal failures', async () => {
		const worker = createWorker();
		const failures: string[] = [];
		const client = new MelonDsWorkerClient({
			createWorker: () => worker,
			onFailure: (error) => failures.push(error.message),
		});
		worker.onerror?.({ message: 'worker crashed' } as never);
		expect(client.error?.message).toBe('worker crashed');
		expect(failures).toEqual(['worker crashed']);

		const worker2 = createWorker();
		const client2 = new MelonDsWorkerClient({ createWorker: () => worker2 });
		worker2.onmessageerror?.({} as never);
		expect(client2.error?.message).toContain('unreadable response');
		const worker3 = createWorker();
		const client3 = new MelonDsWorkerClient({ createWorker: () => worker3 });
		worker3.onmessage?.({ data: { type: 'error', message: 'core died' } } as never);
		expect(client3.error?.message).toBe('core died');
	});
});
