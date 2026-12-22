export const uploadStart = 0xa5;
export const uploadContinue = 0x5a;
export const audioAck = 0x42;

export function makeCart({ type = 0x02, speed = 0x20, maker = 0x01, size = 0x05 } = {}) {
	const rom = new Uint8Array(32768);
	const program = [];
	const labels = new Map();
	const branches = [];
	const emit = (...bytes) => program.push(...bytes);
	const label = (name) => labels.set(name, program.length);
	const branch = (opcode, name) => {
		emit(opcode, 0);
		branches.push([program.length - 1, name]);
	};
	const load = (value) => emit(0xa9, value);
	const store = (address) => emit(0x8d, address & 0xff, address >> 8);
	const waitPort = (address, value, name) => {
		label(name);
		emit(0xad, address & 0xff, address >> 8, 0xc9, value);
		branch(0xd0, name);
	};
	const waitSram = (index, value, name) => {
		label(name);
		emit(0xaf, index, 0x00, 0x70, 0xc9, value);
		branch(0xd0, name);
	};
	const storeSram = (index, value) => {
		load(value);
		emit(0x8f, index, 0x00, 0x70);
	};

	emit(0x78); // SEI
	load(0x00);
	store(0x2121);
	load(0xe0);
	store(0x2122);
	load(0x03);
	store(0x2122);
	load(0x0f);
	store(0x2100);
	waitPort(0x2140, 0xaa, 'ready');
	storeSram(2, 0x11); // The SPC700 boot ROM is waiting for the first upload.
	waitSram(3, uploadStart, 'start');
	load(0x00);
	store(0x2142);
	load(0x02);
	store(0x2143); // SPC700 program destination $0200.
	load(0x01);
	store(0x2141);
	load(0xcc);
	store(0x2140);
	waitPort(0x2140, 0xcc, 'kick');
	storeSram(2, 0x20);
	waitSram(6, uploadContinue, 'first');

	// SPC700 program: report audioAck on port 1, then loop forever.
	const spc = [0x8f, audioAck, 0xf5, 0x2f, 0xfe];
	for (const [index, byte] of spc.entries()) {
		load(byte);
		store(0x2141);
		load(index);
		store(0x2140);
		waitPort(0x2140, index, `echo${index}`);
		if (index === 0) {
			storeSram(2, 0x22);
			waitSram(4, uploadContinue, 'continue');
		}
	}
	// Keep uploading until index 255, then pause across the 256-byte wrap.
	emit(0xa2, spc.length); // LDX #first padding index
	label('padding');
	load(0x9e);
	store(0x2141);
	emit(0x8a); // TXA
	store(0x2140);
	label('paddingEcho');
	emit(0xec, 0x40, 0x21); // CPX $2140
	branch(0xd0, 'paddingEcho');
	emit(0xe8); // INX
	branch(0xd0, 'padding');
	storeSram(2, 0x24);
	waitSram(8, uploadContinue, 'wrap');
	load(0x7d);
	store(0x2141);
	load(0);
	store(0x2140);
	waitPort(0x2140, 0, 'wrapEcho');

	// Request another block at $0400 and pause before transmitting it.
	load(0x04);
	store(0x2143);
	load(1);
	store(0x2141);
	load(2);
	store(0x2140);
	waitPort(0x2140, 2, 'secondKick');
	storeSram(2, 0x25);
	waitSram(9, uploadContinue, 'secondBlock');
	load(0x19);
	store(0x2141);
	load(0);
	store(0x2140);
	waitPort(0x2140, 0, 'secondEcho');

	storeSram(2, 0x23);
	waitSram(7, uploadContinue, 'launch');
	load(0x02);
	store(0x2143); // Start the program at $0200.
	load(0);
	store(0x2141);
	load(2);
	store(0x2140);
	waitPort(0x2141, audioAck, 'audioAck');
	storeSram(2, audioAck);

	label('waitForVblank');
	emit(0x2c, 0x12, 0x42); // BIT $4212: bit 7 is the VBlank status.
	branch(0x10, 'waitForVblank');
	emit(0xe6, 0x00, 0xa5, 0x00, 0x8f, 0x01, 0x00, 0x70); // Increment WRAM, mirror to SRAM.
	label('waitForPicture');
	emit(0x2c, 0x12, 0x42);
	branch(0x30, 'waitForPicture');
	branch(0x80, 'waitForVblank');
	for (const [index, target] of branches) {
		const distance = labels.get(target) - (index + 1);
		if (!Number.isInteger(distance) || distance < -128 || distance > 127) throw new Error(target);
		program[index] = distance & 0xff;
	}
	rom.set(program);

	const header = 0x7fc0;
	rom.set(new globalThis.TextEncoder().encode('ORCADE SRAM IPL TEST '), header);
	rom[header + 0x15] = speed;
	rom[header + 0x16] = type;
	rom[header + 0x17] = size;
	rom[header + 0x18] = 0x01; // 2 KiB battery SRAM.
	rom[header + 0x19] = 0x01;
	rom[header + 0x1a] = maker;
	rom[0x7ffd] = 0x80;
	const checksum = (rom.reduce((sum, byte) => sum + byte, 0) + 0x1fe) & 0xffff;
	const view = new DataView(rom.buffer);
	view.setUint16(header + 0x1c, checksum ^ 0xffff, true);
	view.setUint16(header + 0x1e, checksum, true);
	return rom;
}
