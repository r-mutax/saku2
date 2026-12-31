import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { formatTabTitle, MAX_TABS, TabManager } from "./tabs.ts";

describe("TabManager", () => {
  it("enforces max 16 tabs limit while still focusing existing fileId", () => {
    const mgr = new TabManager();
    for (let i = 1; i <= MAX_TABS; i++) {
      const res = mgr.openTab({ title: `file-${i}.txt`, fileId: `id-${i}` });
      assert.equal(res.ok, true);
    }
    assert.deepEqual(mgr.openTab({ title: "overflow.txt" }), {
      ok: false,
      reason: "max_tabs_reached",
    });
    const focus = mgr.openTab({ title: "file-3.txt", fileId: "id-3" });
    assert.equal(focus.ok, true);
    if (focus.ok) {
      assert.equal(mgr.getActiveTabId(), focus.tab.id);
    }
  });

  it("normalizes empty fileId to null and prevents duplicate file bindings", () => {
    const mgr = new TabManager();
    const a = mgr.openTab({ title: "a.txt", fileId: "" });
    const b = mgr.openTab({ title: "b.txt", fileId: "" });
    assert.equal(a.ok && b.ok, true);
    if (!a.ok || !b.ok) return;
    assert.equal(a.tab.fileId, null);
    assert.equal(b.tab.fileId, null);
    assert.equal(mgr.setFileBinding(a.tab.id, "f1", "a.txt"), true);
    assert.equal(mgr.setFileBinding(b.tab.id, "f1", "dup.txt"), false);
    assert.equal(mgr.setFileBinding(b.tab.id, "f2", "b.txt"), true);
  });

  it("handles switching, line endings, dirty title formatting, and close transitions", () => {
    const mgr = new TabManager();
    const t1 = mgr.openTab({ title: "1.txt" });
    const t2 = mgr.openTab({ title: "2.txt" });
    const t3 = mgr.openTab({ title: "3.txt" });
    if (!t1.ok || !t2.ok || !t3.ok) return;

    assert.equal(mgr.setActiveTab("missing"), false);
    assert.equal(mgr.setActiveTab(t2.tab.id), true);
    mgr.setLineEnding(t2.tab.id, "CRLF");
    assert.equal(mgr.getActiveTab()?.lineEnding, "CRLF");
    assert.equal(t2.tab.dirty, true);
    // 元の改行コードに戻すとクリーンに戻る
    mgr.setLineEnding(t2.tab.id, "LF", false);
    assert.equal(t2.tab.dirty, false);

    mgr.setDirty(t2.tab.id, true);
    assert.equal(formatTabTitle(t2.tab), "2.txt *");
    assert.equal(formatTabTitle(t1.tab), "1.txt");

    // 非アクティブ閉じではアクティブ不変
    assert.deepEqual(mgr.closeTab(t1.tab.id), {
      closed: true,
      needsConfirm: false,
      nextActiveTabId: t2.tab.id,
    });
    // アクティブ dirty は確認必須
    assert.deepEqual(mgr.closeTab(t2.tab.id, false), {
      closed: false,
      needsConfirm: true,
      nextActiveTabId: t2.tab.id,
    });
    assert.deepEqual(mgr.closeTab(t2.tab.id, true), {
      closed: true,
      needsConfirm: false,
      nextActiveTabId: t3.tab.id,
    });
    assert.equal(mgr.getTabs().length, 1);
  });
});
