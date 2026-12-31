export interface TextPatch {
  /** UTF-16 code-unit start offset in text before edit */
  readonly start: number;
  /** UTF-16 code-unit end offset in text before edit */
  readonly end: number;
  /** Text removed from [start, end) */
  readonly deleted: string;
  /** Text inserted at start */
  readonly inserted: string;
}

export interface SelectionRange {
  readonly start: number;
  readonly end: number;
}

export interface ScrollPosition {
  readonly top: number;
  readonly left: number;
}

export type EditKind = "typing" | "delete" | "paste" | "cut" | "replace";

export interface HistoryNode {
  readonly id: number;
  readonly parentId: number | null;
  readonly children: number[];
  readonly branchId: number;
  readonly patch: TextPatch | null;
  readonly timestamp: number;
  lastAccessSeq: number;
  readonly byteSize: number;
  readonly editKind: EditKind;
  readonly selectionBefore: SelectionRange;
  readonly selectionAfter: SelectionRange;
  readonly scrollBefore: ScrollPosition;
  readonly scrollAfter: ScrollPosition;
}

export interface HistoryCommitInput {
  readonly newText: string;
  readonly timestamp: number;
  readonly editKind: EditKind;
  readonly selectionBefore: SelectionRange;
  readonly selectionAfter: SelectionRange;
  readonly scrollBefore: ScrollPosition;
  readonly scrollAfter: ScrollPosition;
}

export interface HistoryCommitResult {
  readonly nodeId: number;
  readonly text: string;
  readonly branched: boolean;
  readonly degraded: boolean;
  readonly prunedNodes: number;
  readonly isDirty: boolean;
}

export interface HistoryMoveResult {
  readonly moved: boolean;
  readonly nodeId: number;
  readonly text: string;
  readonly selection: SelectionRange;
  readonly scroll: ScrollPosition;
  readonly isDirty: boolean;
}

export interface HistoryBranchEntry {
  readonly id: number;
  readonly parentId: number | null;
  readonly branchId: number;
  readonly timestamp: number;
  readonly isCurrent: boolean;
  readonly isSaved: boolean;
  readonly preview: string;
  readonly depth: number;
}
