import { cartridgeChecksums, sha1Hex } from '../../shared/hash';
import { identifyHeader, type HeaderInfo } from '../../shared/systems';

/** Result of identifying a cartridge header and computing its full and canonical checksums. */
export type CartridgeInspection = {
	header: HeaderInfo;
	sha1: string;
	crc32: string;
	canonicalSha1: string | null;
	canonicalCrc32: string | null;
	canonicalSize: number | null;
	headerBytes: number;
};

/**
 * Inspect raw cartridge bytes, identifying the header and computing full and canonical checksums.
 *
 * @param bytes Raw cartridge image bytes.
 * @param fileName File name used as a fallback hint when identifying the header.
 * @param options Optional precomputed header, checksum, or canonical metadata to avoid recomputation.
 * @returns Inspection details including header metadata and checksums, or `null` if unrecognized.
 */
export async function inspectCartridge(
	bytes: ArrayBuffer,
	fileName: string,
	options: {
		sha1?: string;
		header?: HeaderInfo;
		headerBytes?: number;
		known?: Pick<CartridgeInspection, 'crc32' | 'canonicalSha1' | 'canonicalCrc32' | 'canonicalSize'>;
	} = {}
): Promise<CartridgeInspection | null> {
	const header = options.header ?? identifyHeader(bytes, fileName);
	if (!header) return null;
	const headerBytes = header.headerBytes ?? options.headerBytes ?? 0;
	const known = options.known;
	const hasCanonical = headerBytes > 0 && headerBytes < bytes.byteLength;
	const needsChecksums = !known?.crc32 || (hasCanonical && !known.canonicalCrc32);
	const [sha1, checksums, canonicalSha1] = await Promise.all([
		options.sha1 ?? sha1Hex(bytes),
		needsChecksums ? cartridgeChecksums(bytes, headerBytes) : null,
		hasCanonical && !known?.canonicalSha1 ? sha1Hex(new Uint8Array(bytes, headerBytes)) : null,
	]);
	return {
		header,
		sha1,
		crc32: known?.crc32 || checksums!.crc32,
		canonicalSha1: hasCanonical ? known?.canonicalSha1 || canonicalSha1 : null,
		canonicalCrc32: hasCanonical ? known?.canonicalCrc32 || checksums!.canonicalCrc32 : null,
		canonicalSize: hasCanonical ? (known?.canonicalSize ?? bytes.byteLength - headerBytes) : null,
		headerBytes,
	};
}

/**
 * Verify cartridge bytes against an expected SHA-1 digest before selecting a save namespace.
 *
 * @param bytes Raw cartridge image bytes to hash.
 * @param expectedSha1 Expected lowercase hex SHA-1 digest.
 * @returns The matching SHA-1 digest, or `null` if missing or mismatched.
 */
export async function verifyCartridge(bytes: ArrayBuffer, expectedSha1: string): Promise<string | null> {
	if (!expectedSha1) return null;
	const sha1 = await sha1Hex(bytes);
	return sha1 === expectedSha1 ? sha1 : null;
}
