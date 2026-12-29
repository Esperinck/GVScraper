import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("设置关于栏包含开发者与 GitHub 仓库链接", () => {
  const appJs = fs.readFileSync(path.join(ROOT, "src", "web", "app.js"), "utf8");
  assert.match(appJs, /buildAboutSection/);
  assert.match(appJs, /https:\/\/github\.com\/Esperinck\/GVScraper/);
  assert.match(appJs, /Esperinck/);
  assert.match(appJs, /buildAboutSection\(\), buildSettingsFooter\(\)/);
  // 关于栏的开源协议与 GitHub 仓库一致（GPL-3.0，见仓库根目录 LICENSE）。
  assert.match(appJs, /GPL-3\.0/);
  assert.match(appJs, /https:\/\/github\.com\/Esperinck\/GVScraper\/blob\/main\/LICENSE/);
  assert.doesNotMatch(appJs, /Apache-2\.0/);
});
