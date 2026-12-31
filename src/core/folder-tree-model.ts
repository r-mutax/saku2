export interface TreeEntry {
  readonly entry_id: string;
  readonly name: string;
  readonly kind: "dir" | "file";
  readonly sensitive: boolean;
}

export interface FlattenedTreeNode {
  readonly entry: TreeEntry;
  readonly depth: number;
  readonly expanded: boolean;
  readonly loading: boolean;
}

export class FolderTreeModel {
  rootId: string | null = null;
  rootName = "";
  private childrenByDir = new Map<string, TreeEntry[]>();
  private truncatedByDir = new Map<string, boolean>();
  private expanded = new Set<string>();
  private loading = new Set<string>();
  private error = false;

  private static readonly ROOT_KEY = "__root__";

  setRoot(rootId: string, rootName: string): void {
    this.rootId = rootId;
    this.rootName = rootName;
    this.childrenByDir.clear();
    this.truncatedByDir.clear();
    this.expanded.clear();
    this.loading.clear();
    this.error = false;
  }

  clear(): void {
    this.rootId = null;
    this.rootName = "";
    this.childrenByDir.clear();
    this.truncatedByDir.clear();
    this.expanded.clear();
    this.loading.clear();
    this.error = false;
  }

  setLoading(dirEntryId: string | null, active: boolean): void {
    const key = dirEntryId ?? FolderTreeModel.ROOT_KEY;
    if (active) this.loading.add(key);
    else this.loading.delete(key);
  }

  setDirectoryListing(
    dirEntryId: string | null,
    entries: readonly TreeEntry[],
    truncated: boolean,
  ): void {
    const key = dirEntryId ?? FolderTreeModel.ROOT_KEY;
    this.childrenByDir.set(key, entries.slice());
    this.truncatedByDir.set(key, truncated);
    this.loading.delete(key);
    this.error = false;
    if (dirEntryId !== null) this.expanded.add(dirEntryId);
  }

  setError(failed: boolean): void {
    this.error = failed;
  }

  hasError(): boolean {
    return this.error;
  }

  hasLoaded(dirEntryId: string | null): boolean {
    return this.childrenByDir.has(dirEntryId ?? FolderTreeModel.ROOT_KEY);
  }

  isExpanded(dirEntryId: string): boolean {
    return this.expanded.has(dirEntryId);
  }

  collapse(dirEntryId: string): void {
    this.expanded.delete(dirEntryId);
  }

  expand(dirEntryId: string): void {
    this.expanded.add(dirEntryId);
  }

  isAnyTruncated(): boolean {
    for (const v of this.truncatedByDir.values()) {
      if (v) return true;
    }
    return false;
  }

  isRootLoading(): boolean {
    return this.loading.has(FolderTreeModel.ROOT_KEY);
  }

  flatten(): FlattenedTreeNode[] {
    const out: FlattenedTreeNode[] = [];
    const visit = (dirKey: string, depth: number): void => {
      const list = this.childrenByDir.get(dirKey);
      if (!list) return;
      for (const entry of list) {
        const isDir = entry.kind === "dir";
        const isExpanded = isDir && this.expanded.has(entry.entry_id);
        out.push({
          entry,
          depth,
          expanded: isExpanded,
          loading: isDir && this.loading.has(entry.entry_id),
        });
        if (isExpanded) {
          visit(entry.entry_id, depth + 1);
        }
      }
    };
    visit(FolderTreeModel.ROOT_KEY, 0);
    return out;
  }
}
