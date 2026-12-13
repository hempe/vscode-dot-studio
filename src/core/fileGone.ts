/**
 * How long a deleted solution or project file may stay gone before the extension takes it as deleted. A file replaced on disk
 * (git checkout, `sed -i`, an editor's safe write: a new file renamed over the old one) is deleted and created again within
 * milliseconds; VS Code's watcher reports that as a deletion followed by a creation or a change, or merges both into a change.
 */
export const FILE_GONE_MS = 1500;
