// The 65 KiB SND block stores SPC RAM first, followed by little-endian SMP
// fields. Snes9x zeroes the tail and its loader ignores it. Keep an IPL tag
// there so the v12 wire format and same-core instruction timing stay intact.
const marker = new globalThis.TextEncoder().encode('ORCADE-IPL-ROMDEV-1');
const decoder = new globalThis.TextDecoder();
const blockSize = 65 * 1024;
const field = { opcode: 1, cycle: 2, pc: 3, x: 6, negative: 8, zero: 14, mapped: 16 };
const ramSize = 65536;

function audioBlock(bytes) {
	if (bytes.length < 14 || decoder.decode(bytes.subarray(0, 9)) !== '#!s9xsnp:') return null;
	const version = Number(decoder.decode(bytes.subarray(9, 13)));
	if (!Number.isInteger(version) || version < 8 || version > 12 || bytes[13] !== 10) return null;
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	for (let offset = 14; offset + 11 <= bytes.length;) {
		const packed = bytes[offset + 4] === 45 && bytes[offset + 5] === 45;
		const size = packed
			? view.getUint32(offset + 6)
			: Number(decoder.decode(bytes.subarray(offset + 4, offset + 10)));
		const start = offset + 11;
		if (!Number.isInteger(size) || size <= 0 || size > bytes.length - start) return null;
		if (decoder.decode(bytes.subarray(offset, offset + 3)) === 'SND') {
			if (size < ramSize + (field.mapped + 1) * 4) return null;
			const get = (index) => view.getUint32(start + ramSize + index * 4, true);
			return {
				start,
				markerAt: version === 12 && size === blockSize ? start + size - marker.length : null,
				inBoot: get(field.mapped) === 1 && get(field.pc) >= 0xffc0 && get(field.pc) <= 0xffff,
				get,
			};
		}
		offset = start + size;
	}
	return null;
}

function tagged(bytes, block) {
	return block.markerAt !== null && marker.every((value, i) => bytes[block.markerAt + i] === value);
}

export function markSnesState(bytes) {
	const block = audioBlock(bytes);
	if (block?.inBoot && block.markerAt !== null) bytes.set(marker, block.markerAt);
	return bytes;
}

// Equivalent instruction boundaries in the two IPLs. The shared transfer
// instructions perform the same port/RAM accesses. Their in-flight forms
// retain the opcode, cycle, and temporaries; only the instruction address
// changes. Handshakes that use different instructions restart at an equivalent
// polling point without acknowledging a byte or writing SPC RAM twice.
const commonBoot = [0xffc0, 0xffc2, 0xffc3, 0xffc5, 0xffc6, 0xffc7, 0xffc9, 0xffcc, 0xffcf, 0xffd2, 0xffd4, 0xfffb];
const shared = [
	[0xffda, 0xffea], // Poll the next byte index.
	[0xffdc, 0xffec], // Branch on the byte index.
	[0xffde, 0xffee], // Read the pending byte.
	[0xffe0, 0xfff0], // Acknowledge the index.
	[0xffe2, 0xfff2], // Write the byte to SPC RAM.
	[0xffe4, 0xfff4], // Advance the index.
	[0xffe5, 0xfff5], // Continue or cross the page boundary.
	[0xffe7, 0xfff7], // Advance the destination page.
	[0xffef, 0xffd9], // Read the new destination.
	[0xfff1, 0xffdb], // Store the new destination.
	[0xfff3, 0xffdd], // Read the transfer command.
	[0xfff5, 0xffdf], // Echo the transfer command.
	[0xfff7, 0xffe1], // Test whether to start the program.
];

// The SPC interpreter reads each direct-page operand in its first subcycle.
// These are the saved operand-end PC pairs for the instructions that yield.
const pending = [
	[0x7e, 1, 0xffdc, 0xffec],
	[0xe4, 1, 0xffe0, 0xfff0],
	[0xcb, 2, 0xffe2, 0xfff2],
	[0xd7, 4, 0xffe4, 0xfff4],
	[0xba, 2, 0xfff1, 0xffdb],
	[0xda, 3, 0xfff3, 0xffdd],
	[0xba, 2, 0xfff5, 0xffdf],
	[0xc4, 2, 0xfff7, 0xffe1],
];

function continuation(get, toStock) {
	const pc = get(field.pc);
	const cycle = get(field.cycle);
	const opcode = get(field.opcode);
	const from = toStock ? 1 : 0;
	const to = 1 - from;
	if (cycle) {
		if (((opcode === 0xc6 && pc === 0xffc6) || (opcode === 0x8f && [0xffcc, 0xffcf].includes(pc))) && cycle <= 2) {
			return { pc };
		}
		const step = pending.find(([op, max, ...addresses]) => opcode === op && cycle <= max && pc === addresses[from]);
		if (step) return { pc: step[2 + to] };
		if (
			((!toStock && opcode === 0xeb && pc === 0xffd8) || (toStock && opcode === 0xfb && pc === 0xffe6)) &&
			cycle === 1
		) {
			return { pc: toStock ? 0xffd6 : 0xffe4, restart: true };
		}
		if (opcode === 0x7e && cycle === 1 && pc === (toStock ? 0xffe8 : 0xffed)) {
			return { pc: toStock ? 0xffd6 : 0xffec, restart: toStock };
		}
		return null;
	}
	if (commonBoot.includes(pc)) return { pc };
	const step = shared.find((pair) => pair[from] === pc);
	if (step) return { pc: step[to] };
	if (toStock) {
		switch (pc) {
			case 0xffd6:
				return { pc: get(field.negative) ? 0xffeb : 0xffda };
			case 0xffd8:
				return { pc: 0xffef };
			case 0xffe2:
				return { pc: 0xfff8 };
			case 0xffe4:
			case 0xffe6:
				return { pc: 0xffd6 };
			case 0xffe8:
				return { pc: get(field.zero) ? 0xffda : 0xffd6 };
			case 0xfff9:
				return { pc: 0xffda };
		}
	} else {
		switch (pc) {
			case 0xffd6:
				return { pc: 0xffe4 };
			case 0xffd8:
				return { pc: get(field.zero) ? 0xffea : 0xffe4 };
			case 0xffe9:
				return { pc: 0xffd6 };
			case 0xffeb:
				return { pc: 0xffea };
			case 0xffed:
				return { pc: get(field.negative) ? 0xffd8 : 0xffea };
			case 0xfff8:
			case 0xfff9:
				return { pc: 0xffe2 };
		}
	}
	return null;
}

function translate(bytes, block, toStock) {
	const next = continuation(block.get, toStock);
	if (!next) return null;
	const result = bytes.slice();
	const view = new DataView(result.buffer, result.byteOffset, result.byteLength);
	const set = (index, value) => view.setUint32(block.start + ramSize + index * 4, value, true);
	set(field.pc, next.pc);
	if (next.restart) set(field.cycle, 0);
	// The stock IPL uses X as scratch during a transfer. The replacement
	// uses zero for its TEST register read and its program-entry pointer.
	if (!toStock && block.get(field.pc) >= 0xffd6) set(field.x, 0);
	if (toStock) result.fill(0, block.markerAt, block.markerAt + marker.length);
	return result;
}

export function prepareSnesState(bytes) {
	const block = audioBlock(bytes);
	return block?.inBoot && !tagged(bytes, block) ? translate(bytes, block, false) : bytes;
}

export function portableSnesState(bytes) {
	const block = audioBlock(bytes);
	return block?.inBoot && tagged(bytes, block) ? translate(bytes, block, true) : bytes;
}
