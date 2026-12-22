import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { checkpointPlaytime } from '../../../../../src/storage/indexed-db/playtime';

const sha1 = 'b'.repeat(40);

beforeEach(() => {
	vi.stubGlobal('indexedDB', new IDBFactory());
});

describe('playtime checkpoint adapter', () => {
	it('rejects invalid checkpoints and keeps session checkpoints idempotent', async () => {
		await expect(checkpointPlaytime('bad', 's1', 10)).rejects.toThrow('Invalid playtime checkpoint.');
		await expect(checkpointPlaytime(sha1, '', 10)).rejects.toThrow('Invalid playtime checkpoint.');
		await expect(checkpointPlaytime(sha1, 's1', -1)).rejects.toThrow('Invalid playtime checkpoint.');
		expect(await checkpointPlaytime(sha1.toUpperCase(), 'one', 100)).toBe(100);
		expect(await checkpointPlaytime(sha1, 'one', 100)).toBe(100);
		expect(await checkpointPlaytime(sha1, 'one', 40)).toBe(100);
		expect(await checkpointPlaytime(sha1, 'two', 50)).toBe(150);
		await expect(checkpointPlaytime('c'.repeat(40), 'one', 200)).rejects.toThrow(
			'Playtime session belongs to another game.'
		);
	});
});
