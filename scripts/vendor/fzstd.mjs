import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { packNpm } from './shared/npm-pack.mjs';
import { sha256 } from './shared/integrity.mjs';
import { withStagedOutput } from './shared/stage.mjs';

const version = '0.1.1';
const integrity = 'sha512-dkuVSOKKwh3eas5VkJy1AW1vFpet8TA/fGmVA5krThl8YcOVE/8ZIoEA1+U1vEn5ckxxhLirSdY837azmbaNHA==';
const sourceSha256 = '1a901fc5a58c349bbdb4f2aa1e688637ef56891ec58243a9f0cd863166b0d2a4';
const typesSha256 = '1c760da0ee927ecfdaf9dcf4427e1670fbed2368a1b39e2f749770a19db3dcb3';
const licenseSha256 = '62249119bb7df6e54300f37a37145c26a6d4420410aac8881a119c5b427cf751';
const destination = fileURLToPath(new URL('../../vendor/fzstd/', import.meta.url));

withStagedOutput(destination, (stage, temp) => {
	const archive = packNpm(`fzstd@${version}`, temp, integrity);
	const readPack = (path) => execFileSync('tar', ['-xOf', archive, `package/${path}`]);
	const source = readPack('esm/index.mjs');
	const types = readPack('lib/index.d.ts');
	const license = readPack('LICENSE');
	if (sha256(source) !== sourceSha256) throw new Error('fzstd source checksum mismatch.');
	if (sha256(types) !== typesSha256) throw new Error('fzstd types checksum mismatch.');
	if (sha256(license) !== licenseSha256) throw new Error('fzstd license checksum mismatch.');

	writeFileSync(join(stage, 'fzstd.js'), source);
	writeFileSync(join(stage, 'fzstd.d.ts'), types);
	writeFileSync(join(stage, 'LICENSE'), license);
});
