export type IndexedFile = {relativePath: string; extension: string};
export type FileFilter = string;

export function matchingFiles(files: IndexedFile[], query: string, filter: FileFilter) {
  const term = query.trim().toLowerCase();
  return files.filter(file => {
    const extension = file.extension.toLowerCase();
    return (filter === 'all' || filter === 'missing3mf' || extension === filter)
      && (!term || file.relativePath.toLowerCase().includes(term) || extension === term.replace(/^\./, ''));
  });
}

export function acceptsFileType(files: IndexedFile[] | undefined, filter: FileFilter): boolean {
  if (filter === 'all') return true;
  if (!files) return false;
  return filter === 'missing3mf'
    ? !files.some(file => file.extension.toLowerCase() === '3mf')
    : matchingFiles(files, '', filter).length > 0;
}
