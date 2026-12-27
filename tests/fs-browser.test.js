import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { listDirectories } from "../src/fs-browser.js";

test("Web 目录浏览器：只返回子目录、排序并给出上级目录", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gvscraper-browser-"));
  try {
    await fsp.mkdir(path.join(tmp, "b-dir"));
    await fsp.mkdir(path.join(tmp, "A-dir"));
    await fsp.writeFile(path.join(tmp, "file.txt"), "x");
    const result = await listDirectories(tmp);
    assert.equal(result.path, tmp);
    assert.equal(result.parent, path.dirname(tmp));
    assert.deepEqual(result.directories.map((item) => item.name), ["A-dir", "b-dir"]);
    assert.ok(result.roots.length > 0);
    await assert.rejects(() => listDirectories(path.join(tmp, "missing")), /目录不存在/);
    await assert.rejects(() => listDirectories(path.join(tmp, "file.txt")), /不是目录/);
  } finally {
    await fsp.rm(tmp, { recursive: true, force: true });
  }
});
