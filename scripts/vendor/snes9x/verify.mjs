import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export function getTable(source, name, width) {
	const match = source.match(
		new RegExp(`(?:static\\s+)?const[^\\n]*?\\b${name}(?:\\[\\d+\\])+\\s*=\\s*\\{([\\s\\S]*?)\\};`)
	);
	assert.ok(match, `Could not find ${name} in the pinned source`);
	const body = match[1];
	const values = body
		.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, '')
		.match(/-?0x[\da-f]+/gi)
		.map((number) => (number.startsWith('-') ? -Number(number.slice(1)) : Number(number)));
	const bytes = Buffer.alloc(values.length * width);
	values.forEach((value, index) => {
		if (width === 1) bytes.writeUInt8(value & 255, index);
		else bytes.writeUInt16LE(value & 65535, index * 2);
	});
	return { definition: match[0], body, bytes };
}

export function checkFirmwareImage(stage, temp, patterns, replacement) {
	const host = join(temp, 'snes9x.cjs');
	cpSync(join(stage, 'snes9x.js'), host);
	const verify = join(temp, 'verify.cjs');
	writeFileSync(
		verify,
		`
		const create = require(process.argv[2]);
		create({ locateFile: () => process.argv[3] }).then((module) => {
			for (const [name, hex, present] of JSON.parse(process.argv[4])) {
				if (Buffer.from(module.HEAPU8.buffer).includes(Buffer.from(hex, 'hex')) !== present) {
					throw new Error(\`Incorrect firmware data in staged WASM: \${name}\`);
				}
			}
		}).catch((error) => { console.error(error); process.exitCode = 1; });
	`
	);
	execFileSync(
		process.execPath,
		[
			verify,
			host,
			join(stage, 'snes9x.wasm'),
			JSON.stringify([
				...patterns.map(([name, bytes]) => [name, bytes.toString('hex'), false]),
				['romdev IPL', replacement.toString('hex'), true],
			]),
		],
		{ stdio: 'inherit' }
	);
}
