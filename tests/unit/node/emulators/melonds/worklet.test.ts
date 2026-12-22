import { describe, expect, it, vi } from 'vitest';

type AudioPacket = Int16Array | null;
type TestPort<T> = { onmessage?: (event: { data: T }) => void; close(): void };
type SourcePort = TestPort<AudioPacket>;
type Sink = {
	port: TestPort<{ port: SourcePort }>;
	process(inputs: unknown[], outputs: Float32Array[][]): boolean;
};

describe('melonDS audio worklet', () => {
	it('DS audio buffers, resamples, and starts fresh after a stream reset', async () => {
		const outputRate = 48_000;
		let SinkClass: (new () => Sink) | undefined;
		vi.stubGlobal(
			'AudioWorkletProcessor',
			class {
				port = { close() {} };
			}
		);
		vi.stubGlobal('registerProcessor', (_name: string, processor: new () => Sink) => {
			SinkClass = processor;
		});
		vi.stubGlobal('sampleRate', outputRate);

		// @ts-expect-error The browser worklet script has no TypeScript declarations.
		await import('../../../../../src/emulators/melonds/worklet.js');
		expect(SinkClass).toBeDefined();
		const sink = new SinkClass!();
		const source: SourcePort = { close() {} };
		sink.port.onmessage?.({ data: { port: source } });
		const write = (data: AudioPacket) => source.onmessage?.({ data });
		const quantum = () => {
			const channels = [new Float32Array(128), new Float32Array(128)];
			sink.process([], [channels]);
			return channels;
		};
		const pcm = new Int16Array(2200 * 2);
		for (let frame = 0; frame < 2200; frame += 1) {
			pcm[frame * 2] = 1000 + frame * 8;
			pcm[frame * 2 + 1] = -pcm[frame * 2];
		}

		write(pcm.subarray(0, 1100 * 2));
		expect(quantum()[0].every((sample) => sample === 0)).toBe(true);
		write(pcm.subarray(1100 * 2));
		const [left, right] = quantum();
		expect(left[0]).toBe(1000 / 32768);
		expect(right.every((sample, index) => sample === -left[index])).toBe(true);
		const sourceRate = 33_513_982 / 1024;
		const ideal = (1000 + (100 * 8 * sourceRate) / outputRate) / 32768;
		expect(Math.abs(left[100] - ideal)).toBeLessThan(1 / 32768);

		write(null);
		expect(quantum()[0].every((sample) => sample === 0)).toBe(true);
		write(pcm);
		expect(quantum()[0][0]).toBe(1000 / 32768);
		const drain = Array.from({ length: 28 }, () => quantum()[0]);
		expect(drain.at(-1)?.every((sample) => sample === 0)).toBe(true);
		write(pcm.subarray(0, 200 * 2));
		expect(quantum()[0].every((sample) => sample === 0)).toBe(true);
	});
});
