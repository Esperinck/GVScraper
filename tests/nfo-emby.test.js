import test from "node:test";
import assert from "node:assert/strict";
import { buildNfo } from "../src/export.js";

test("NFO：厂商（工作室）去重归一，厂牌与厂商同名时不重复写 label", () => {
  const base = { title: "T", originalTitle: "T", code: "KDE057", actors: [], tags: [] };
  for (const studio of ["KO-VIDEO", "KO COMPANY", "KO", "KOカンパニー", "KO VIDEO"]) {
    const nfo = buildNfo({ ...base, studio });
    assert.match(nfo, /<studio>KO VIDEO<\/studio>/, studio);
    assert.equal((nfo.match(/<studio>/g) || []).length, 1, studio);
  }
  const same = buildNfo({ ...base, studio: "KO-VIDEO", label: "KO VIDEO" });
  assert.ok(!same.includes("<label>"), "厂牌与厂商归一后同名，不重复写 label");
  const diff = buildNfo({ ...base, studio: "KO COMPANY", label: "DEEP" });
  assert.match(diff, /<studio>KO VIDEO<\/studio>/);
  assert.match(diff, /<label>DEEP<\/label>/);
});
