export type SnapshotFile = {relativePath: string; sha256: string; sizeBytes: number};
export type FileDifference = {path: string; kind: 'added' | 'modified' | 'removed'};

export function compareSnapshots(before: SnapshotFile[], after: SnapshotFile[]): FileDifference[] {
  const previous = new Map(before.map(file => [file.relativePath, file.sha256]));
  const next = new Map(after.map(file => [file.relativePath, file.sha256]));
  const changes: FileDifference[] = [];
  for (const [path, hash] of next) {
    if (!previous.has(path)) changes.push({path, kind: 'added'});
    else if (previous.get(path) !== hash) changes.push({path, kind: 'modified'});
  }
  for (const path of previous.keys()) {
    if (!next.has(path)) changes.push({path, kind: 'removed'});
  }
  return changes.sort((a, b) => a.path.localeCompare(b.path, 'de'));
}
