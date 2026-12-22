import createModule from '../../../vendor/melonds/melonds.js';
import { DS_FRAME_MS } from './timing.js';

const SCREEN_BYTES = 256 * 192 * 4;
const AUDIO_FRAMES = 2048;
const STATE_HEADER_BYTES = 16;
const MAX_STATE_BYTES = 64 * 1024 * 1024;
const MELONDS_STATE_MAJOR = 12;
const MELONDS_STATE_MINOR = 1;
let core;
let audioPointer;
let audioPort;
let audioPhase = 0;
let running = false;
let audible = false;
let speed = 1;
let buttons = 0;
let x = -1;
let y = -1;
let videoRequested = false;
let videoReady = false;
let nextFrameAt = 0;
let timer;
let clockVersion = 0;
const ready = new MessageChannel();
ready.port1.onmessage = ({ data }) => runFrame(data);

function copyToHeap(bytes, callback) {
	if (!bytes?.length) return callback(0, 0);
	const pointer = core._malloc(bytes.length);
	if (!pointer) throw new Error('Nintendo DS ran out of memory.');
	try {
		core.HEAPU8.set(bytes, pointer);
		return callback(pointer, bytes.length);
	} finally {
		core._free(pointer);
	}
}

async function boot({ core: coreBytes, rom, battery }) {
	if (!(coreBytes instanceof ArrayBuffer) || !coreBytes.byteLength) {
		throw new Error('Nintendo DS core bytes are required. Open Settings → Emulator cores to import the core.');
	}
	core = await createModule({ wasmBinary: coreBytes });
	const size = rom instanceof Blob ? rom.size : rom.byteLength;
	const destination = core._nds_allocate_rom(size);
	if (!destination) throw new Error('Nintendo DS could not allocate memory for this ROM.');
	if (rom instanceof Blob) {
		const reader = rom.stream().getReader();
		let offset = 0;
		try {
			for (;;) {
				const { value, done } = await reader.read();
				if (done) break;
				if (value.length > size - offset) throw new Error('The ROM changed while it was being read.');
				core.HEAPU8.set(value, destination + offset);
				offset += value.length;
			}
			if (offset !== size) throw new Error('The ROM could not be read completely.');
		} finally {
			await reader.cancel().catch(() => {});
			reader.releaseLock();
		}
	} else {
		core.HEAPU8.set(new Uint8Array(rom), destination);
	}
	if (core.HEAPU8[destination + 0x12] === 3) {
		throw new Error('This game requires DSi mode. Orcade supports Nintendo DS mode.');
	}
	if (!copyToHeap(battery, (pointer, length) => core._nds_boot(pointer, length))) {
		throw new Error('Nintendo DS could not start this ROM with the selected battery save.');
	}
	audioPointer = core._malloc(AUDIO_FRAMES * 4);
	if (!audioPointer) throw new Error('Nintendo DS could not allocate its audio buffer.');
	return core._nds_save_size();
}

function getFrame() {
	const pixels = new Uint8ClampedArray(SCREEN_BYTES * 2);
	for (let screen = 0; screen < 2; screen += 1) {
		const pointer = core._nds_screen(screen);
		const bgra = core.HEAPU8.subarray(pointer, pointer + SCREEN_BYTES);
		const start = screen * SCREEN_BYTES;
		// The melonDS software framebuffer is BGRA. Canvas ImageData uses RGBA.
		for (let offset = 0; offset < SCREEN_BYTES; offset += 4) {
			const target = start + offset;
			pixels[target] = bgra[offset + 2];
			pixels[target + 1] = bgra[offset + 1];
			pixels[target + 2] = bgra[offset];
			pixels[target + 3] = bgra[offset + 3];
		}
	}
	return pixels;
}

function sendVideo() {
	// The player asks for another frame after it paints, so a busy UI cannot queue video.
	if (!running || !videoReady || !videoRequested) return;
	videoReady = videoRequested = false;
	const pixels = getFrame();
	self.postMessage({ type: 'frame', pixels }, [pixels.buffer]);
}

function scheduleFrame() {
	const version = clockVersion;
	const delay = nextFrameAt - performance.now();
	if (delay <= 0) ready.port2.postMessage(version);
	else timer = setTimeout(() => runFrame(version), Math.ceil(delay));
}

function runFrame(version) {
	if (!running || version !== clockVersion) return;
	timer = undefined;
	try {
		if (!core._nds_frame(buttons, x, y)) throw new Error('The Nintendo DS game stopped.');
		const frames = core._nds_audio(audioPointer, AUDIO_FRAMES);
		// At 1× forward every block. Audible fast-forward keeps the original pitch.
		if (++audioPhase === speed) {
			audioPhase = 0;
			if (audible && audioPort && frames) {
				const pcm = new Int16Array(core.HEAPU8.buffer, audioPointer, frames * 2).slice();
				audioPort.postMessage(pcm, [pcm.buffer]);
			}
		}
		if (core._nds_take_save_dirty()) self.postMessage({ type: 'batteryDirty' });
		videoReady = true;
		sendVideo();
		// Bound the backlog after a stall without tying emulation to display refresh.
		nextFrameAt = Math.max(nextFrameAt + DS_FRAME_MS / speed, performance.now() - 2 * DS_FRAME_MS);
		scheduleFrame();
	} catch (error) {
		running = false;
		audioPort?.postMessage(null);
		self.postMessage({ type: 'error', message: error instanceof Error ? error.message : String(error) });
	}
}

function setPlayback(playback) {
	const clockChanged = running !== playback.running || speed !== playback.speed;
	if (clockChanged || audible !== playback.audible) {
		audioPhase = 0;
		audioPort?.postMessage(null);
	}
	running = playback.running;
	speed = playback.speed;
	audible = playback.audible;
	if (!clockChanged) return;
	clockVersion += 1;
	clearTimeout(timer);
	timer = undefined;
	videoReady = false;
	videoRequested = running;
	if (running) {
		nextFrameAt = performance.now();
		scheduleFrame();
	}
}

function batteryData() {
	const size = core._nds_save_size();
	const pointer = core._nds_save_data();
	return size && pointer ? core.HEAPU8.slice(pointer, pointer + size) : null;
}

function saveState() {
	const size = core._nds_save_state();
	if (!size) throw new Error('Nintendo DS could not create a save state.');
	const pointer = core._nds_state_data();
	try {
		return core.HEAPU8.slice(pointer, pointer + size);
	} finally {
		core._nds_release_state();
	}
}

function loadState(bytes, external) {
	const incoming = readStateSections(bytes);
	if (!incoming) return { loaded: false, pixels: null };
	const major = incoming.view.getUint16(4, true);
	const minor = incoming.view.getUint16(6, true);
	if (external && (major !== MELONDS_STATE_MAJOR || minor !== MELONDS_STATE_MINOR)) {
		throw new Error(
			`This melonDS state uses format ${major}.${minor}. Orcade imports external melonDS states in format 12.1.`
		);
	}
	const rollback = saveState();
	if (external && !matchesRunningCartridge(incoming, readStateSections(rollback))) {
		return { loaded: false, pixels: null };
	}
	const battery = batteryData();
	let loaded = false;
	try {
		loaded = Boolean(copyToHeap(bytes, (pointer, length) => core._nds_load_state(pointer, length)));
	} finally {
		restoreAfterLoad(loaded ? null : rollback, battery);
	}
	return { loaded, pixels: loaded ? getFrame() : null };
}

function restoreAfterLoad(rollback, battery) {
	try {
		const restored = !rollback || copyToHeap(rollback, (pointer, length) => core._nds_load_state(pointer, length));
		const batteryRestored =
			!battery || copyToHeap(battery, (pointer, length) => core._nds_replace_save(pointer, length));
		core._nds_take_save_dirty();
		if (!restored || !batteryRestored) throw new Error('Nintendo DS state rollback failed.');
	} catch (error) {
		// A damaged session must stop before it can flush cartridge data.
		setPlayback({ running: false, audible: false, speed });
		const message = 'Nintendo DS could not restore the running game. Reopen it to continue.';
		self.postMessage({ type: 'error', message });
		throw new Error(message, { cause: error });
	}
}

// The native reader looks up sections by name. Check all boundaries and reject
// duplicate names before passing any file into WASM.
function readStateSections(bytes) {
	if (!(bytes instanceof Uint8Array) || bytes.length < 32 || bytes.length > MAX_STATE_BYTES) return null;
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	if (view.getUint32(0, false) !== 0x4d454c4e || view.getUint32(8, true) !== bytes.length) return null;
	const sections = new Map();
	let offset = STATE_HEADER_BYTES;
	while (offset < bytes.length) {
		if (bytes.length - offset < STATE_HEADER_BYTES) return null;
		const name = String.fromCharCode(...bytes.subarray(offset, offset + 4));
		const size = view.getUint32(offset + 4, true);
		if (size < STATE_HEADER_BYTES || size > bytes.length - offset || sections.has(name)) return null;
		sections.set(name, { start: offset + STATE_HEADER_BYTES, end: offset + size });
		offset += size;
	}
	return { view, sections };
}

function matchesRunningCartridge(incoming, running) {
	if (!running || incoming.sections.size !== running.sections.size) return false;
	for (const [name, { start, end }] of running.sections) {
		const section = incoming.sections.get(name);
		if (!section || section.end - section.start !== end - start) return false;
	}
	// NDSG starts with the console mode. NDSC and GBAC end with each cart's
	// type and checksum. The native cart loaders return early on a mismatch
	// without failing the overall load, so compare those fields first.
	const cart = running.sections.get('NDCS');
	// Retail carts serialize SRAM length after the three common 32-bit fields.
	return (
		sameStateField(incoming, running, 'NDSG', 0, 4) &&
		sameStateField(incoming, running, 'NDSC', -8, 8) &&
		sameStateField(incoming, running, 'GBAC', -8, 8) &&
		(!cart || cart.end - cart.start === 12 || sameStateField(incoming, running, 'NDCS', 12, 4))
	);
}

function sameStateField(incoming, running, name, offset, length) {
	const expected = running.sections.get(name);
	const actual = incoming.sections.get(name);
	if (!expected || !actual) return false;
	const actualOffset = offset < 0 ? actual.end + offset : actual.start + offset;
	const expectedOffset = offset < 0 ? expected.end + offset : expected.start + offset;
	if (actualOffset < actual.start || actualOffset + length > actual.end) return false;
	for (let index = 0; index < length; index += 1) {
		if (incoming.view.getUint8(actualOffset + index) !== running.view.getUint8(expectedOffset + index))
			return false;
	}
	return true;
}

self.onmessage = async ({ data }) => {
	const { id, type } = data;
	try {
		let value;
		switch (type) {
			case 'boot':
				value = await boot(data);
				break;
			case 'playback':
				setPlayback(data);
				return;
			case 'input':
				({ buttons, x, y } = data);
				return;
			case 'video':
				videoRequested = true;
				sendVideo();
				return;
			case 'audioPort':
				audioPort?.close();
				audioPort = data.port;
				return;
			case 'save':
				value = saveState();
				break;
			case 'load':
				value = loadState(data.bytes, data.external);
				break;
			case 'battery':
				value = batteryData();
				break;
			case 'replaceBattery': {
				value = Boolean(copyToHeap(data.bytes, (pointer, length) => core._nds_replace_save(pointer, length)));
				if (value) core._nds_reset();
				break;
			}
			case 'stepBarrier':
				break;
			case 'restart':
				core._nds_reset();
				break;
			default:
				throw new Error('Unknown Nintendo DS operation.');
		}
		const buffer = value instanceof Uint8Array ? value.buffer : value?.pixels?.buffer;
		self.postMessage({ type: 'result', id, value }, buffer ? [buffer] : []);
	} catch (error) {
		self.postMessage({ type: 'error', id, message: error instanceof Error ? error.message : String(error) });
	}
};
