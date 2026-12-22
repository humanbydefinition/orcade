/** Build a RetroArch v1 test file with one core data block and a terminator. */
export function retroArchState(payload: Uint8Array): Uint8Array<ArrayBuffer> {
	const memoryStart = 16;
	const endStart = memoryStart + Math.ceil(payload.length / 8) * 8;
	const bytes = new Uint8Array(endStart + 8);
	const encoder = new TextEncoder();
	bytes.set(encoder.encode('RASTATE\x01MEM '));
	new DataView(bytes.buffer).setUint32(12, payload.length, true);
	bytes.set(payload, memoryStart);
	bytes.set(encoder.encode('END '), endStart);
	return bytes;
}
