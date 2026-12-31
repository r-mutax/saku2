import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  BranchHistory,
  computeTextPatch,
  HISTORY_MAX_LEAVES,
  shouldBreakGroup,
} from "./branch-history.ts";
import {
  formatHistoryPreview,
  isSensitiveFileName,
  MASKED_PREVIEW,
} from "./sensitive-path.ts";

const SEL = { start: 0, end: 0 };
const SCR = { top: 0, left: 0 };

function commitSimple(h: BranchHistory, newText: string, timestamp: number, editKind: "typing" | "paste" = "typing") {
  return h.commit({
    newText,
    timestamp,
    editKind,
    selectionBefore: SEL,
    selectionAfter: { start: newText.length, end: newText.length },
    scrollBefore: SCR,
    scrollAfter: SCR,
  });
}

describe("BranchHistory", () => {
  it("preserves redo branch across undo/redo and branch edits", () => {
    const h = new BranchHistory("a", undefined, 1);
    const r1 = commitSimple(h, "ab", 2);
    assert.equal(r1.branched, false);

    const u = h.undo();
    assert.equal(u.moved, true);
    assert.equal(u.text, "a");
    assert.equal(u.isDirty, false);

    const r = h.redo();
    assert.equal(r.moved, true);
    assert.equal(r.text, "ab");

    h.undo();
    const r2 = commitSimple(h, "ac", 3);
    assert.equal(r2.branched, true);
    assert.equal(h.getLeafCount(), 2);

    const jumped = h.jumpTo(r1.nodeId);
    assert.equal(jumped.text, "ab");
    assert.equal(jumped.isDirty, true);
  });

  it("tracks savedNodeId and clears dirty when returning to saved node", () => {
    const h = new BranchHistory("v0", undefined, 1);
    assert.equal(h.isDirty(), false);
    commitSimple(h, "v1", 2);
    assert.equal(h.isDirty(), true);
    h.markSaved();
    assert.equal(h.isDirty(), false);
    commitSimple(h, "v2", 3);
    assert.equal(h.isDirty(), true);
    const back = h.undo();
    assert.equal(back.text, "v1");
    assert.equal(back.isDirty, false);
  });

  it("prunes oldest inactive leaf respecting jumpTo LRU refresh", () => {
    const h = new BranchHistory("root", undefined, 0);
    const rootId = h.getCurrentNodeId();
    const branchIds: number[] = [];
    for (let i = 1; i <= HISTORY_MAX_LEAVES; i++) {
      h.jumpTo(rootId);
      branchIds.push(commitSimple(h, `branch-${i}`, i).nodeId);
    }
    // branch-1 に再アクセスして LRU を延命する
    h.jumpTo(branchIds[0]);
    h.jumpTo(rootId);
    commitSimple(h, "branch-new", 99);
    assert.equal(h.getLeafCount(), HISTORY_MAX_LEAVES);
    // branch-1 は生き残り、次に古かった branch-2 が削除されていること
    assert.equal(h.jumpTo(branchIds[0]).moved, true);
    assert.equal(h.jumpTo(branchIds[1]).moved, false);
  });

  it("collapses oldest root node when exceeding maxNodes and nulls collapsed savedNodeId", () => {
    const h = new BranchHistory("0", { maxNodes: 5 }, 0);
    commitSimple(h, "01", 1);
    h.markSaved();
    const savedId = h.getSavedNodeId();
    assert.notEqual(savedId, null);

    commitSimple(h, "012", 2);
    commitSimple(h, "0123", 3);
    commitSimple(h, "01234", 4);
    commitSimple(h, "012345", 5);
    assert.ok(h.getNodeCount() <= 5);
    assert.equal(h.getSavedNodeId(), savedId);

    commitSimple(h, "0123456", 6);
    assert.ok(h.getNodeCount() <= 5);
    assert.equal(h.getSavedNodeId(), null);
    assert.equal(h.isDirty(), true);
    assert.equal(h.getText(), "0123456");
  });

  it("prunes when cumulative diff bytes exceed maxDiffBytes", () => {
    const h = new BranchHistory("base", { maxDiffBytes: 1024 }, 0);
    const rootId = h.getCurrentNodeId();
    for (let i = 0; i < 6; i++) {
      h.jumpTo(rootId);
      commitSimple(h, "base" + String(i).repeat(200), i + 1, "paste");
    }
    assert.ok(h.getTotalDiffBytes() <= 1024);
  });

  it("does not degrade on a 6 MiB base file and listBranches stays lightweight", () => {
    const bigBase = "x".repeat(6 * 1024 * 1024);
    const h = new BranchHistory(bigBase, undefined, 0);
    const res = commitSimple(h, bigBase + "!", 1);
    assert.equal(res.degraded, false);
    assert.equal(h.getNodeCount(), 2);

    const list = h.listBranches("big.txt");
    assert.equal(list.length, 2);
    assert.equal(list[1].preview, "!");

    const maskedList = h.listBranches(".env.local");
    assert.equal(maskedList[0].preview, MASKED_PREVIEW);
    assert.equal(maskedList[1].preview, MASKED_PREVIEW);

    const undone = h.undo();
    assert.equal(undone.text.length, bigBase.length);
  });

  it("keeps UTF-16 surrogate pairs intact in computeTextPatch", () => {
    const patch = computeTextPatch("a😀b", "a😁b");
    assert.notEqual(patch, null);
    if (!patch) return;
    assert.equal(patch.deleted, "😀");
    assert.equal(patch.inserted, "😁");
  });

  it("degrades cleanly to a checkpoint when single edit diff exceeds maxDiffBytes", () => {
    const h = new BranchHistory("small", { maxDiffBytes: 1024 }, 0);
    const res = commitSimple(h, "z".repeat(2048), 1, "paste");
    assert.equal(res.degraded, true);
    assert.equal(h.getNodeCount(), 1);
    assert.equal(h.getSavedNodeId(), null);
  });

  it("groups typing edits within 500ms unless boundary or paste/cut", () => {
    assert.equal(shouldBreakGroup(100, "typing", 350, "typing", "a"), false);
    assert.equal(shouldBreakGroup(100, "typing", 700, "typing", "a"), true);
    assert.equal(shouldBreakGroup(100, "typing", 200, "typing", " "), true);
    assert.equal(shouldBreakGroup(100, "typing", 200, "paste", "a"), true);
  });
});

describe("sensitive-path", () => {
  it("matches representative sensitive fixtures including Windows ADS and trailing dots", () => {
    const positives = [
      ".env",
      ".env.local",
      ".env:stream",
      "C:\\app\\.ENV.production",
      "foo.pem",
      "foo.pem.",
      "foo.pem:$DATA",
      "server.KEY",
      "cert.pfx",
      "id_rsa",
      "id_rsa.pub",
      "credentials.json",
      "api_token.txt",
      "my_secret_notes.md",
    ];
    for (const name of positives) {
      assert.equal(isSensitiveFileName(name), true, `expected sensitive: ${name}`);
      assert.equal(formatHistoryPreview("top secret body", name), MASKED_PREVIEW);
    }

    const negatives = ["README.md", "memo.txt", "main.ts", "env-notes.md"];
    for (const name of negatives) {
      assert.equal(isSensitiveFileName(name), false, `expected non-sensitive: ${name}`);
    }
  });
});
