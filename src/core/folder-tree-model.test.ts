import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { FolderTreeModel } from "./folder-tree-model.ts";

describe("FolderTreeModel", () => {
  it("lazily flattens expanded directories and tracks truncation", () => {
    const model = new FolderTreeModel();
    model.setRoot("r1", "saku2");
    model.setDirectoryListing(
      null,
      [
        { entry_id: "e1", name: "src", kind: "dir", sensitive: false },
        { entry_id: "e2", name: "README.md", kind: "file", sensitive: false },
      ],
      false,
    );
    assert.deepEqual(
      model.flatten().map((n) => `${n.depth}:${n.entry.name}`),
      ["0:src", "0:README.md"],
    );

    model.setDirectoryListing(
      "e1",
      [{ entry_id: "e3", name: ".env.local", kind: "file", sensitive: true }],
      true,
    );
    assert.deepEqual(
      model.flatten().map((n) => `${n.depth}:${n.entry.name}`),
      ["0:src", "1:.env.local", "0:README.md"],
    );
    assert.equal(model.isAnyTruncated(), true);

    model.collapse("e1");
    assert.deepEqual(
      model.flatten().map((n) => `${n.depth}:${n.entry.name}`),
      ["0:src", "0:README.md"],
    );

    model.clear();
    assert.equal(model.rootId, null);
    assert.equal(model.flatten().length, 0);
  });
});
