import { NES_SAMPLE_RATE } from './timing.js';

const CAPACITY = 8192;
const MASK = CAPACITY - 1;

class NesAudioSink extends AudioWorkletProcessor {
	constructor(options) {
		super();
		this.sourceRate = options?.processorOptions?.sourceRate ?? NES_SAMPLE_RATE;
		this.prefill = Math.min(CAPACITY * 0.35, Math.ceil(this.sourceRate * 0.06));
		this.samples = new Int16Array(CAPACITY * 2);
		this.read = 0;
		this.write = 0;
		this.phase = 0;
		this.primed = false;
		this.step = this.sourceRate / sampleRate;
		this.port.onmessage = ({ data: { port } }) => {
			this.source?.close();
			this.source = port;
			this.reset();
			port.onmessage = ({ data }) => this.enqueue(data);
		};
	}

	reset() {
		this.read = this.write = this.phase = 0;
		this.primed = false;
	}

	enqueue(pcm) {
		if (pcm === null) {
			this.reset();
			return;
		}
		for (let i = 0; i < pcm.length; i += 2) {
			const target = (this.write++ & MASK) * 2;
			this.samples[target] = pcm[i];
			this.samples[target + 1] = pcm[i + 1];
		}
		this.read = Math.max(this.read, this.write - CAPACITY);
	}

	process(_inputs, outputs) {
		const [left, right] = outputs[0];
		const fill = this.write - this.read;
		if (!this.primed && fill < this.prefill) return true;
		this.primed = true;
		// Keep the queue near its target when the hardware and emulation clocks drift.
		const drift = Math.max(-0.002, Math.min(0.002, (fill - this.prefill) / (this.sourceRate * 8)));
		const step = this.step * (1 + drift);
		for (let i = 0; i < left.length; i += 1) {
			const advance = Math.floor(this.phase + step);
			if (this.write - this.read <= Math.max(1, advance)) {
				this.primed = false;
				this.phase = 0;
				break;
			}
			const current = (this.read & MASK) * 2;
			const next = ((this.read + 1) & MASK) * 2;
			left[i] = (this.samples[current] + (this.samples[next] - this.samples[current]) * this.phase) / 32768;
			right[i] =
				(this.samples[current + 1] + (this.samples[next + 1] - this.samples[current + 1]) * this.phase) / 32768;
			this.phase += step - advance;
			this.read += advance;
		}
		return true;
	}
}

registerProcessor('orcade-nes-audio', NesAudioSink);
