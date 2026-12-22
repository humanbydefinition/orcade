// Delete the thumbnail first so a failure leaves the save state recoverable.
export async function removeStoredState(files, path, persist, state, thumbnail) {
    if (persist) {
        if (!navigator.storage?.getDirectory)
            throw new Error('Save storage is unavailable.');
        let dir = await navigator.storage.getDirectory();
        for (const segment of path.split('/').filter(Boolean))
            dir = await dir.getDirectoryHandle(segment, { create: false });
        for (const name of [thumbnail, state]) {
            try {
                await dir.removeEntry(name);
            }
            catch (error) {
                if (error?.name !== 'NotFoundError')
                    throw error;
            }
            files.delete(name);
        }
    }
    else {
        files.delete(thumbnail);
        files.delete(state);
    }
}
