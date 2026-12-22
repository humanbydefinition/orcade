type Destroyable = { destroy(): Promise<void> };
/** Mounted emulator SDK handle capable of constructing and starting a destroyable play instance. */
export type StartableSdk<P extends Destroyable> = {
	createPlay(...args: unknown[]): P;
	start(): PromiseLike<P>;
};

/**
 * Start an SDK instance while retaining its live play handle so a failed startup
 * still destroys any mounted resources.
 *
 * @param sdk - Mounted SDK instance to start.
 * @returns Resolved play instance once startup succeeds.
 */
export async function startWithCleanup<P extends Destroyable>(sdk: StartableSdk<P>): Promise<P> {
	const createPlay = sdk.createPlay;
	let created: P | undefined;
	sdk.createPlay = function (...args: unknown[]): P {
		created = createPlay.apply(this, args);
		return created;
	};
	try {
		return await sdk.start();
	} catch (error) {
		await created?.destroy().catch(() => {});
		throw error;
	} finally {
		sdk.createPlay = createPlay;
	}
}
