// Synthetic NES ROM generator for FCEUmm compatibility tests (mapper 0, hand-assembled).
// The program fills the nametable with a solid tile, cycles the backdrop color
// from an NMI frame counter, echoes the joypad byte and frame counter into
// battery RAM at $6000, increments the battery counter while A is held, and
// plays a pulse tone worth of audio samples.
class Asm {
	constructor(org = 0x8000) {
		this.org = org;
		this.bytes = [];
		this.labels = new Map();
		this.fixups = [];
	}
	pc() {
		return this.org + this.bytes.length;
	}
	label(name) {
		this.labels.set(name, this.pc());
	}
	emit(...bytes) {
		this.bytes.push(...bytes);
	}
	imm(opcode, value) {
		this.emit(opcode, value & 0xff);
	}
	abs(opcode, addr) {
		this.emit(opcode, addr & 0xff, (addr >> 8) & 0xff);
	}
	absLabel(opcode, name) {
		const at = this.bytes.length + 1;
		this.emit(opcode, 0, 0);
		this.fixups.push({ at, label: name });
	}
	branch(opcode, name) {
		const at = this.bytes.length + 1;
		this.emit(opcode, 0);
		this.fixups.push({ at, label: name, branch: true });
	}
	jumpLabel(name) {
		this.absLabel(0x4c, name);
	}
	resolve() {
		for (const fix of this.fixups) {
			const target = this.labels.get(fix.label);
			if (target === undefined) throw new Error(`unknown label ${fix.label}`);
			if (fix.branch) {
				const offset = target - (this.org + fix.at + 1);
				if (offset < -128 || offset > 127) throw new Error(`branch out of range ${fix.label}`);
				this.bytes[fix.at] = offset & 0xff;
			} else {
				this.bytes[fix.at] = target & 0xff;
				this.bytes[fix.at + 1] = (target >> 8) & 0xff;
			}
		}
		return Uint8Array.from(this.bytes);
	}
}

export function buildRom({ pal = false, battery = true } = {}) {
	const asm = new Asm(0x8000);
	// reset
	asm.label('reset');
	asm.emit(0x78); // SEI
	asm.emit(0xd8); // CLD
	asm.imm(0xa2, 0xff); // LDX #$FF
	asm.emit(0x9a); // TXS
	asm.label('vblank1');
	asm.abs(0x2c, 0x2002); // BIT $2002
	asm.branch(0x10, 'vblank1'); // BPL
	asm.label('vblank2');
	asm.abs(0x2c, 0x2002);
	asm.branch(0x10, 'vblank2');
	asm.imm(0xa9, 0x00); // LDA #0
	asm.abs(0x8d, 0x2000); // STA $2000
	asm.abs(0x8d, 0x2001); // STA $2001
	// pulse 1 tone: duty/vol, period, length
	asm.imm(0xa9, 0x9f);
	asm.abs(0x8d, 0x4000);
	asm.imm(0xa9, 0xfd);
	asm.abs(0x8d, 0x4002);
	asm.imm(0xa9, 0xf8);
	asm.abs(0x8d, 0x4003);
	asm.imm(0xa9, 0x01);
	asm.abs(0x8d, 0x4015);
	// palette via $3F00..
	asm.abs(0xad, 0x2002); // LDA $2002 (latch reset)
	asm.imm(0xa9, 0x3f);
	asm.abs(0x8d, 0x2006);
	asm.imm(0xa9, 0x00);
	asm.abs(0x8d, 0x2006);
	for (const color of [0x0f, 0x16, 0x21, 0x31]) {
		asm.imm(0xa9, color);
		asm.abs(0x8d, 0x2007);
	}
	// fill nametable $2000 with tile 1, 4 pages
	asm.abs(0xad, 0x2002);
	asm.imm(0xa9, 0x20);
	asm.abs(0x8d, 0x2006);
	asm.imm(0xa9, 0x00);
	asm.abs(0x8d, 0x2006);
	asm.imm(0xa9, 0x04);
	asm.emit(0x85, 0x12); // STA $12 (page counter)
	asm.label('page');
	asm.imm(0xa2, 0x00); // LDX #0
	asm.imm(0xa9, 0x01); // LDA #1
	asm.label('fill');
	asm.abs(0x8d, 0x2007);
	asm.emit(0xe8); // INX
	asm.branch(0xd0, 'fill'); // BNE
	asm.emit(0xc6, 0x12); // DEC $12
	asm.branch(0xd0, 'page');
	// attribute table $23C0, 64 zero bytes
	asm.abs(0xad, 0x2002);
	asm.imm(0xa9, 0x23);
	asm.abs(0x8d, 0x2006);
	asm.imm(0xa9, 0xc0);
	asm.abs(0x8d, 0x2006);
	asm.imm(0xa2, 0x40);
	asm.imm(0xa9, 0x00);
	asm.label('attr');
	asm.abs(0x8d, 0x2007);
	asm.emit(0xca); // DEX
	asm.branch(0xd0, 'attr');
	// enable rendering + NMI
	asm.imm(0xa9, 0x80);
	asm.abs(0x8d, 0x2000);
	asm.imm(0xa9, 0x1e);
	asm.abs(0x8d, 0x2001);
	asm.imm(0xa9, 0x00);
	asm.abs(0x8d, 0x2005);
	asm.abs(0x8d, 0x2005);
	asm.label('main');
	asm.jumpLabel('main');
	// NMI handler
	asm.label('nmi');
	asm.emit(0x48); // PHA
	asm.emit(0x8a); // TXA
	asm.emit(0x48); // PHA
	asm.emit(0xe6, 0x10); // INC $10 frame counter
	asm.imm(0xa9, 0x01); // LDA #1
	asm.abs(0x8d, 0x4016); // STA $4016 strobe
	asm.imm(0xa9, 0x00);
	asm.abs(0x8d, 0x4016);
	asm.imm(0xa2, 0x08); // LDX #8
	asm.label('poll');
	asm.abs(0xad, 0x4016); // LDA $4016
	asm.emit(0x4a); // LSR A
	asm.emit(0x26, 0x11); // ROL $11
	asm.emit(0xca); // DEX
	asm.branch(0xd0, 'poll');
	asm.emit(0xa5, 0x11); // LDA $11
	asm.abs(0x8d, 0x6001); // STA $6001 joypad echo
	asm.imm(0x29, 0x80); // AND #$80 (A button)
	asm.branch(0xf0, 'noa'); // BEQ
	asm.abs(0xee, 0x6000); // INC $6000 battery counter
	asm.label('noa');
	asm.emit(0xa5, 0x10); // LDA $10
	asm.abs(0x8d, 0x6002); // STA $6002 frame echo
	// backdrop color = frame counter & $3F
	asm.abs(0xad, 0x2002);
	asm.imm(0xa9, 0x3f);
	asm.abs(0x8d, 0x2006);
	asm.imm(0xa9, 0x00);
	asm.abs(0x8d, 0x2006);
	asm.emit(0xa5, 0x10);
	asm.imm(0x29, 0x3f);
	asm.abs(0x8d, 0x2007);
	// retrigger tone for first 120 frames
	asm.emit(0xa5, 0x10);
	asm.imm(0xc9, 0x78); // CMP #$78
	asm.branch(0xb0, 'skipaudio'); // BCS
	asm.imm(0xa9, 0xf8);
	asm.abs(0x8d, 0x4003);
	asm.label('skipaudio');
	asm.emit(0x68); // PLA
	asm.emit(0xaa); // TAX
	asm.emit(0x68); // PLA
	asm.emit(0x40); // RTI
	asm.label('irq');
	asm.emit(0x40);

	const code = asm.resolve();
	const prg = new Uint8Array(0x8000).fill(0xea);
	prg.set(code, 0);
	const vec = (addr) => asm.labels.get(addr);
	const writeVec = (offset, addr) => {
		prg[offset] = addr & 0xff;
		prg[offset + 1] = (addr >> 8) & 0xff;
	};
	writeVec(0x7ffa, vec('nmi'));
	writeVec(0x7ffc, vec('reset'));
	writeVec(0x7ffe, vec('irq'));
	const chr = new Uint8Array(0x2000);
	chr.fill(0xff, 16, 24); // tile 1 plane 0 = solid; plane 1 at +8 stays 0 -> pattern 01
	const header = new Uint8Array(16);
	// NES 2.0: byte 9 = PRG/CHR size MSB (0), byte 10 = PRG RAM sizes
	// (low nibble volatile shift, high nibble battery-backed shift; 0x70 = 8 KiB
	// battery-backed), byte 12 = region (1 = PAL).
	header.set([
		0x4e,
		0x45,
		0x53,
		0x1a,
		0x02,
		0x01,
		battery ? 0x02 : 0x00,
		0x08,
		0,
		0,
		battery ? 0x70 : 0x00,
		0,
		pal ? 1 : 0,
		0,
		0,
		0,
	]);
	return concat([header, prg, chr]);
}

function concat(parts) {
	const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
	let at = 0;
	for (const part of parts) {
		out.set(part, at);
		at += part.length;
	}
	return out;
}
