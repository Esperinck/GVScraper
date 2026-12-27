import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { probeDurationSeconds } from "../src/duration.js";

function box(type, payload) {
  const out = Buffer.alloc(8 + payload.length);
  out.writeUInt32BE(out.length, 0);
  out.write(type, 4, "ascii");
  payload.copy(out, 8);
  return out;
}

test("读取 MP4 容器时长：只读 moov/mvhd，支持 moov 位于文件尾部", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gvscraper-duration-"));
  try {
    const mvhd = Buffer.alloc(100);
    mvhd[0] = 0;
    mvhd.writeUInt32BE(1000, 12);
    mvhd.writeUInt32BE(7_690_000, 16);
    const data = Buffer.concat([
      box("ftyp", Buffer.from("isom\0\0\0\0isom")),
      box("free", Buffer.alloc(16)),
      box("mdat", Buffer.alloc(2048)),
      box("moov", box("mvhd", mvhd)),
    ]);
    const file = path.join(tmp, "sample.mp4");
    await fsp.writeFile(file, data);
    assert.equal(await probeDurationSeconds(file), 7690);
    assert.equal(await probeDurationSeconds(path.join(tmp, "missing.mp4")), null);
  } finally {
    await fsp.rm(tmp, { recursive: true, force: true });
  }
});
