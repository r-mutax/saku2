import { getUtf8ByteLength } from "./document.ts";
import { formatHistoryPreview, isSensitiveFileName, MASKED_PREVIEW } from "./sensitive-path.ts";
import type {
  EditKind,
  HistoryBranchEntry,
  HistoryCommitInput,
  HistoryCommitResult,
  HistoryMoveResult,
  HistoryNode,
  ScrollPosition,
  SelectionRange,
  TextPatch,
} from "./types.ts";

export const HISTORY_MAX_LEAVES = 10;
export const HISTORY_MAX_NODES = 200;
export const HISTORY_MAX_DIFF_BYTES = 5 * 1024 * 1024;
export const HISTORY_GROUP_INTERVAL_MS = 500;
const NODE_METADATA_OVERHEAD_BYTES = 128;

export interface BranchHistoryLimits {
  readonly maxLeaves?: number;
  readonly maxNodes?: number;
  readonly maxDiffBytes?: number;
}

function isLowSurrogate(code: number): boolean {
  return code >= 0xdc00 && code <= 0xdfff;
}

function isHighSurrogate(code: number): boolean {
  return code >= 0xd800 && code <= 0xdbff;
}

export function computeTextPatch(before: string, after: string): TextPatch | null {
  if (before === after) return null;
  const beforeLen = before.length;
  const afterLen = after.length;
  let start = 0;
  while (start < beforeLen && start < afterLen && before.charCodeAt(start) === after.charCodeAt(start)) {
    start++;
  }
  // サロゲートペアの分断を防ぐ
  if (
    start > 0 &&
    ((start < beforeLen && isLowSurrogate(before.charCodeAt(start)) && isHighSurrogate(before.charCodeAt(start - 1))) ||
      (start < afterLen && isLowSurrogate(after.charCodeAt(start)) && isHighSurrogate(after.charCodeAt(start - 1))))
  ) {
    start--;
  }

  let endBefore = beforeLen;
  let endAfter = afterLen;
  while (
    endBefore > start &&
    endAfter > start &&
    before.charCodeAt(endBefore - 1) === after.charCodeAt(endAfter - 1)
  ) {
    endBefore--;
    endAfter--;
  }
  if (
    (endBefore < beforeLen && endBefore > start && isHighSurrogate(before.charCodeAt(endBefore - 1)) && isLowSurrogate(before.charCodeAt(endBefore))) ||
    (endAfter < afterLen && endAfter > start && isHighSurrogate(after.charCodeAt(endAfter - 1)) && isLowSurrogate(after.charCodeAt(endAfter)))
  ) {
    endBefore++;
    endAfter++;
  }

  return {
    start,
    end: endBefore,
    deleted: before.slice(start, endBefore),
    inserted: after.slice(start, endAfter),
  };
}

export function applyPatchForward(text: string, patch: TextPatch): string {
  return text.slice(0, patch.start) + patch.inserted + text.slice(patch.end);
}

export function applyPatchBackward(text: string, patch: TextPatch): string {
  const insertedEnd = patch.start + patch.inserted.length;
  return text.slice(0, patch.start) + patch.deleted + text.slice(insertedEnd);
}

function estimateNodeBytes(patch: TextPatch | null): number {
  if (!patch) return NODE_METADATA_OVERHEAD_BYTES;
  return (
    NODE_METADATA_OVERHEAD_BYTES +
    getUtf8ByteLength(patch.deleted) +
    getUtf8ByteLength(patch.inserted)
  );
}

function isWhitespaceBoundary(text: string): boolean {
  return text.length > 0 && /[\s\r\n]/.test(text);
}

export function shouldBreakGroup(
  prevTimestamp: number,
  prevKind: EditKind,
  nextTimestamp: number,
  nextKind: EditKind,
  insertedOrDeleted: string,
): boolean {
  if (nextKind === "paste" || nextKind === "cut" || nextKind === "replace") return true;
  if (prevKind !== nextKind) return true;
  if (nextTimestamp - prevTimestamp > HISTORY_GROUP_INTERVAL_MS) return true;
  if (isWhitespaceBoundary(insertedOrDeleted)) return true;
  return false;
}

function describePatchPreview(patch: TextPatch | null, baseText: string, filePathOrName?: string | null): string {
  if (filePathOrName && isSensitiveFileName(filePathOrName)) {
    return MASKED_PREVIEW;
  }
  if (!patch) {
    return formatHistoryPreview(baseText.slice(0, 64), filePathOrName);
  }
  if (patch.inserted.length > 0) {
    return formatHistoryPreview(patch.inserted.slice(0, 64), filePathOrName);
  }
  return formatHistoryPreview(`-${patch.deleted.slice(0, 64)}`, filePathOrName);
}

const ZERO_SELECTION: SelectionRange = { start: 0, end: 0 };
const ZERO_SCROLL: ScrollPosition = { top: 0, left: 0 };

/**
 * ベース本文（アクティブタブと参照共有）＋文字範囲パッチ差分ツリー。
 * `maxDiffBytes` はパッチ差分＋ノードメタデータ合計のみを計上し、
 * 6〜10 MiB のファイルを開いた直後に誤縮退しないようにする。
 */
export class BranchHistory {
  private baseText: string;
  private currentText: string;
  private nodes: Map<number, HistoryNode>;
  private rootId: number;
  private currentId: number;
  private savedNodeId: number | null;
  private nextNodeId: number;
  private nextBranchId: number;
  private accessSeq: number;
  private activeChildByNode: Map<number, number>;
  private totalDiffBytes: number;
  private readonly maxLeaves: number;
  private readonly maxNodes: number;
  private readonly maxDiffBytes: number;

  constructor(initialText: string, limits?: BranchHistoryLimits, timestamp = 0) {
    this.maxLeaves = limits?.maxLeaves ?? HISTORY_MAX_LEAVES;
    this.maxNodes = limits?.maxNodes ?? HISTORY_MAX_NODES;
    this.maxDiffBytes = limits?.maxDiffBytes ?? HISTORY_MAX_DIFF_BYTES;

    this.baseText = initialText;
    this.currentText = initialText;
    this.nodes = new Map();
    this.rootId = 1;
    this.currentId = 1;
    this.savedNodeId = 1;
    this.nextNodeId = 2;
    this.nextBranchId = 1;
    this.accessSeq = 1;
    this.activeChildByNode = new Map();

    const root: HistoryNode = {
      id: 1,
      parentId: null,
      children: [],
      branchId: 1,
      patch: null,
      timestamp,
      lastAccessSeq: 1,
      byteSize: estimateNodeBytes(null),
      editKind: "replace",
      selectionBefore: ZERO_SELECTION,
      selectionAfter: ZERO_SELECTION,
      scrollBefore: ZERO_SCROLL,
      scrollAfter: ZERO_SCROLL,
    };
    this.nodes.set(1, root);
    this.totalDiffBytes = root.byteSize;
  }

  getText(): string {
    return this.currentText;
  }

  getCurrentNodeId(): number {
    return this.currentId;
  }

  getSavedNodeId(): number | null {
    return this.savedNodeId;
  }

  isDirty(): boolean {
    return this.currentId !== this.savedNodeId;
  }

  markSaved(): void {
    this.savedNodeId = this.currentId;
  }

  getNodeCount(): number {
    return this.nodes.size;
  }

  getLeafCount(): number {
    let leaves = 0;
    for (const node of this.nodes.values()) {
      if (node.children.length === 0) leaves++;
    }
    return leaves;
  }

  getTotalDiffBytes(): number {
    return this.totalDiffBytes;
  }

  private bumpAccess(nodeId: number): void {
    const node = this.nodes.get(nodeId);
    if (!node) return;
    this.accessSeq++;
    node.lastAccessSeq = this.accessSeq;
  }

  private touchAncestors(nodeId: number): void {
    this.accessSeq++;
    const seq = this.accessSeq;
    let cursor: number | null = nodeId;
    while (cursor !== null) {
      const node = this.nodes.get(cursor);
      if (!node) break;
      node.lastAccessSeq = seq;
      if (node.parentId !== null) {
        this.activeChildByNode.set(node.parentId, node.id);
      }
      cursor = node.parentId;
    }
  }

  private pathFromRoot(nodeId: number): number[] {
    const path: number[] = [];
    let cursor: number | null = nodeId;
    while (cursor !== null) {
      path.push(cursor);
      const node = this.nodes.get(cursor);
      if (!node) break;
      cursor = node.parentId;
    }
    path.reverse();
    return path;
  }

  private materializeText(targetId: number): string {
    const path = this.pathFromRoot(targetId);
    let text = this.baseText;
    for (let i = 1; i < path.length; i++) {
      const node = this.nodes.get(path[i]);
      if (node?.patch) {
        text = applyPatchForward(text, node.patch);
      }
    }
    return text;
  }

  commit(input: HistoryCommitInput): HistoryCommitResult {
    const patch = computeTextPatch(this.currentText, input.newText);
    if (!patch) {
      return {
        nodeId: this.currentId,
        text: this.currentText,
        branched: false,
        degraded: false,
        prunedNodes: 0,
        isDirty: this.isDirty(),
      };
    }

    const patchBytes = estimateNodeBytes(patch);
    // ルートメタデータ＋新ノードの合計が上限を超過する場合は新ルートへ縮退
    if (patchBytes + NODE_METADATA_OVERHEAD_BYTES > this.maxDiffBytes) {
      const removed = this.nodes.size;
      this.resetToCheckpoint(input.newText, input.timestamp, input.selectionAfter, input.scrollAfter);
      return {
        nodeId: this.currentId,
        text: this.currentText,
        branched: false,
        degraded: true,
        prunedNodes: removed,
        isDirty: this.isDirty(),
      };
    }

    const parent = this.nodes.get(this.currentId);
    if (!parent) {
      this.resetToCheckpoint(input.newText, input.timestamp, input.selectionAfter, input.scrollAfter);
      return {
        nodeId: this.currentId,
        text: this.currentText,
        branched: false,
        degraded: true,
        prunedNodes: 0,
        isDirty: this.isDirty(),
      };
    }

    const branched = parent.children.length > 0;
    const branchId = branched ? ++this.nextBranchId : parent.branchId;
    const nodeId = this.nextNodeId++;
    this.accessSeq++;

    const node: HistoryNode = {
      id: nodeId,
      parentId: parent.id,
      children: [],
      branchId,
      patch,
      timestamp: input.timestamp,
      lastAccessSeq: this.accessSeq,
      byteSize: patchBytes,
      editKind: input.editKind,
      selectionBefore: input.selectionBefore,
      selectionAfter: input.selectionAfter,
      scrollBefore: input.scrollBefore,
      scrollAfter: input.scrollAfter,
    };

    parent.children.push(nodeId);
    this.activeChildByNode.set(parent.id, nodeId);
    this.nodes.set(nodeId, node);
    this.totalDiffBytes += node.byteSize;
    this.currentId = nodeId;
    this.currentText = input.newText;

    const enforce = this.enforceLimits();
    return {
      nodeId: this.currentId,
      text: this.currentText,
      branched,
      degraded: enforce.degraded,
      prunedNodes: enforce.prunedNodes,
      isDirty: this.isDirty(),
    };
  }

  private resetToCheckpoint(
    text: string,
    timestamp: number,
    selection: SelectionRange,
    scroll: ScrollPosition,
  ): void {
    const newId = this.nextNodeId++;
    this.accessSeq++;
    const root: HistoryNode = {
      id: newId,
      parentId: null,
      children: [],
      branchId: ++this.nextBranchId,
      patch: null,
      timestamp,
      lastAccessSeq: this.accessSeq,
      byteSize: estimateNodeBytes(null),
      editKind: "replace",
      selectionBefore: selection,
      selectionAfter: selection,
      scrollBefore: scroll,
      scrollAfter: scroll,
    };
    this.baseText = text;
    this.currentText = text;
    this.nodes.clear();
    this.activeChildByNode.clear();
    this.nodes.set(newId, root);
    this.rootId = newId;
    this.currentId = newId;
    this.savedNodeId = null;
    this.totalDiffBytes = root.byteSize;
  }

  private pruneOldestInactiveLeaf(): number {
    const activeSet = new Set(this.pathFromRoot(this.currentId));
    let oldestLeaf: HistoryNode | null = null;
    for (const node of this.nodes.values()) {
      if (node.children.length > 0) continue;
      if (activeSet.has(node.id)) continue;
      if (!oldestLeaf || node.lastAccessSeq < oldestLeaf.lastAccessSeq) {
        oldestLeaf = node;
      }
    }
    if (!oldestLeaf) return 0;

    let pruned = 0;
    let cursorId: number | null = oldestLeaf.id;
    while (cursorId !== null && cursorId !== this.rootId) {
      const node = this.nodes.get(cursorId);
      if (!node || node.children.length > 0 || activeSet.has(node.id)) break;
      const parentId = node.parentId;
      this.nodes.delete(node.id);
      this.activeChildByNode.delete(node.id);
      this.totalDiffBytes -= node.byteSize;
      if (this.savedNodeId === node.id) {
        this.savedNodeId = null;
      }
      pruned++;

      if (parentId !== null) {
        const parent = this.nodes.get(parentId);
        if (parent) {
          const idx = parent.children.indexOf(node.id);
          if (idx >= 0) parent.children.splice(idx, 1);
          if (this.activeChildByNode.get(parentId) === node.id) {
            const fallback = parent.children[parent.children.length - 1];
            if (fallback !== undefined) {
              this.activeChildByNode.set(parentId, fallback);
            } else {
              this.activeChildByNode.delete(parentId);
            }
          }
        }
      }
      cursorId = parentId;
    }
    return pruned;
  }

  private collapseRoot(): boolean {
    const root = this.nodes.get(this.rootId);
    if (!root || root.children.length !== 1) return false;
    if (this.currentId === this.rootId) return false;

    const childId = root.children[0];
    const child = this.nodes.get(childId);
    if (!child || !child.patch) return false;

    this.baseText = applyPatchForward(this.baseText, child.patch);
    this.totalDiffBytes -= root.byteSize;
    this.totalDiffBytes -= child.byteSize;

    const newRoot: HistoryNode = {
      id: child.id,
      parentId: null,
      children: child.children,
      branchId: child.branchId,
      patch: null,
      timestamp: child.timestamp,
      lastAccessSeq: child.lastAccessSeq,
      byteSize: estimateNodeBytes(null),
      editKind: child.editKind,
      selectionBefore: child.selectionBefore,
      selectionAfter: child.selectionAfter,
      scrollBefore: child.scrollBefore,
      scrollAfter: child.scrollAfter,
    };

    if (this.savedNodeId === root.id) {
      this.savedNodeId = null;
    }
    this.nodes.delete(root.id);
    this.activeChildByNode.delete(root.id);
    this.nodes.set(newRoot.id, newRoot);
    this.rootId = newRoot.id;
    this.totalDiffBytes += newRoot.byteSize;
    return true;
  }

  private enforceLimits(): { prunedNodes: number; degraded: boolean } {
    let prunedNodes = 0;

    while (this.getLeafCount() > this.maxLeaves) {
      const removed = this.pruneOldestInactiveLeaf();
      if (removed === 0) break;
      prunedNodes += removed;
    }

    while (this.nodes.size > this.maxNodes || this.totalDiffBytes > this.maxDiffBytes) {
      const removed = this.pruneOldestInactiveLeaf();
      if (removed > 0) {
        prunedNodes += removed;
        continue;
      }
      if (this.collapseRoot()) {
        prunedNodes++;
        continue;
      }
      break;
    }

    if (this.totalDiffBytes > this.maxDiffBytes) {
      const current = this.nodes.get(this.currentId);
      const removed = this.nodes.size;
      this.resetToCheckpoint(
        this.currentText,
        current?.timestamp ?? 0,
        current?.selectionAfter ?? ZERO_SELECTION,
        current?.scrollAfter ?? ZERO_SCROLL,
      );
      return { prunedNodes: prunedNodes + removed, degraded: true };
    }

    return { prunedNodes, degraded: false };
  }

  undo(): HistoryMoveResult {
    const current = this.nodes.get(this.currentId);
    if (!current || current.parentId === null || !current.patch) {
      return {
        moved: false,
        nodeId: this.currentId,
        text: this.currentText,
        selection: current?.selectionAfter ?? ZERO_SELECTION,
        scroll: current?.scrollAfter ?? ZERO_SCROLL,
        isDirty: this.isDirty(),
      };
    }

    const parentId = current.parentId;
    this.currentText = applyPatchBackward(this.currentText, current.patch);
    this.currentId = parentId;
    this.activeChildByNode.set(parentId, current.id);
    this.bumpAccess(current.id);
    this.bumpAccess(parentId);

    return {
      moved: true,
      nodeId: this.currentId,
      text: this.currentText,
      selection: current.selectionBefore,
      scroll: current.scrollBefore,
      isDirty: this.isDirty(),
    };
  }

  redo(): HistoryMoveResult {
    const current = this.nodes.get(this.currentId);
    if (!current || current.children.length === 0) {
      return {
        moved: false,
        nodeId: this.currentId,
        text: this.currentText,
        selection: current?.selectionAfter ?? ZERO_SELECTION,
        scroll: current?.scrollAfter ?? ZERO_SCROLL,
        isDirty: this.isDirty(),
      };
    }

    const preferred = this.activeChildByNode.get(current.id);
    const nextId =
      preferred !== undefined && current.children.includes(preferred)
        ? preferred
        : current.children[current.children.length - 1];
    const next = this.nodes.get(nextId);
    if (!next || !next.patch) {
      return {
        moved: false,
        nodeId: this.currentId,
        text: this.currentText,
        selection: current.selectionAfter,
        scroll: current.scrollAfter,
        isDirty: this.isDirty(),
      };
    }

    this.currentText = applyPatchForward(this.currentText, next.patch);
    this.currentId = next.id;
    this.activeChildByNode.set(current.id, next.id);
    this.bumpAccess(next.id);

    return {
      moved: true,
      nodeId: this.currentId,
      text: this.currentText,
      selection: next.selectionAfter,
      scroll: next.scrollAfter,
      isDirty: this.isDirty(),
    };
  }

  jumpTo(targetId: number): HistoryMoveResult {
    const target = this.nodes.get(targetId);
    if (!target) {
      return {
        moved: false,
        nodeId: this.currentId,
        text: this.currentText,
        selection: ZERO_SELECTION,
        scroll: ZERO_SCROLL,
        isDirty: this.isDirty(),
      };
    }

    const text = this.materializeText(targetId);
    this.currentId = targetId;
    this.currentText = text;
    this.touchAncestors(targetId);

    return {
      moved: true,
      nodeId: this.currentId,
      text: this.currentText,
      selection: target.selectionAfter,
      scroll: target.scrollAfter,
      isDirty: this.isDirty(),
    };
  }

  /**
   * 反復 DFS かつパッチ差分プレビューのみを生成し、
   * 6〜10 MiB ファイル × 200 ノードでも全文コピーによるメモリ爆発を防ぐ。
   */
  listBranches(filePathOrName?: string | null): HistoryBranchEntry[] {
    const entries: HistoryBranchEntry[] = [];
    const stack: Array<{ nodeId: number; depth: number }> = [
      { nodeId: this.rootId, depth: 0 },
    ];
    while (stack.length > 0) {
      const frame = stack.pop();
      if (!frame) break;
      const node = this.nodes.get(frame.nodeId);
      if (!node) continue;
      entries.push({
        id: node.id,
        parentId: node.parentId,
        branchId: node.branchId,
        timestamp: node.timestamp,
        isCurrent: node.id === this.currentId,
        isSaved: node.id === this.savedNodeId,
        preview: describePatchPreview(node.patch, this.baseText, filePathOrName),
        depth: frame.depth,
      });
      for (let i = node.children.length - 1; i >= 0; i--) {
        const childId = node.children[i];
        const child = this.nodes.get(childId);
        const childDepth =
          child && child.branchId !== node.branchId ? frame.depth + 1 : frame.depth;
        stack.push({ nodeId: childId, depth: childDepth });
      }
    }
    return entries;
  }
}
