import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { pickDirectory } from "../src/fs-picker.js";

function fakeSpawn({ stdout = "", stderr = "", code = 0, error = null, hold = false } = {}) {
  const calls = [];
  const release = [];
  const spawnImpl = (command, args, options) => {
    calls.push({ command, args, options });
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    const finish = () => {
      if (error) child.emit("error", error);
      else {
        if (stdout) child.stdout.emit("data", Buffer.from(stdout, "utf8"));
        if (stderr) child.stderr.emit("data", Buffer.from(stderr, "utf8"));
        child.emit("close", code);
      }
    };
    if (hold) release.push(finish);
    else process.nextTick(finish);
    return child;
  };
  return { calls, spawnImpl, release };
}

test("Windows：调用系统文件夹选择框，返回选中目录或取消状态", async () => {
  const ok = fakeSpawn({ stdout: "D:\\GV Library\n" });
  const chosen = await pickDirectory("C:\\Start", { platform: "win32", spawnImpl: ok.spawnImpl });
  assert.deepEqual(chosen, { canceled: false, path: "D:\\GV Library" });
  assert.equal(ok.calls[0].command, "powershell.exe");
  assert.ok(ok.calls[0].args.includes("-STA"));
  assert.ok(ok.calls[0].args.includes("-WindowStyle"));
  assert.ok(ok.calls[0].args.some((arg) => arg.includes("BrowseForFolder")));
  assert.equal(ok.calls[0].options.windowsHide, false);
  assert.equal(ok.calls[0].options.env.GV_PICK_INITIAL, "C:\\Start");

  const cancel = fakeSpawn({ stdout: "__CANCEL__" });
  const result = await pickDirectory("", { platform: "win32", spawnImpl: cancel.spawnImpl });
  assert.deepEqual(result, { canceled: true, path: null });
});

test("系统选择器失败时给出错误，不修改调用方路径", async () => {
  const fail = fakeSpawn({ code: 1, stderr: "dialog failed" });
  await assert.rejects(
    () => pickDirectory("C:\\Start", { platform: "win32", spawnImpl: fail.spawnImpl }),
    /无法打开系统目录选择窗口/,
  );
});

test("同一时间只允许一个系统目录选择窗口", async () => {
  const first = fakeSpawn({ stdout: "D:\\One", hold: true });
  const pending = pickDirectory("", { platform: "win32", spawnImpl: first.spawnImpl });
  await assert.rejects(() => pickDirectory("", { platform: "win32", spawnImpl: fakeSpawn({ stdout: "D:\\Two" }).spawnImpl }), /已有一个系统目录选择窗口/);
  first.release[0]();
  assert.deepEqual(await pending, { canceled: false, path: "D:\\One" });
  // 结束后锁释放，可再次调用。
  assert.deepEqual(await pickDirectory("", { platform: "win32", spawnImpl: fakeSpawn({ stdout: "D:\\Two" }).spawnImpl }), { canceled: false, path: "D:\\Two" });
});
