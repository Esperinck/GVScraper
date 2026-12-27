import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { closeNetworkBridge, detectPython, getUniversalFetch } from "../src/bridge.js";

test("持久 Python 网络桥：并发请求不阻塞 Node 事件循环", async (t) => {
  if (!detectPython()) {
    t.skip("当前环境没有可用的 Python");
    return;
  }
  const server = http.createServer((req, res) => {
    setTimeout(() => {
      res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
      res.end(req.url);
    }, 300);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const baseUrl = `http://127.0.0.1:${address.port}`;
  const fetchImpl = getUniversalFetch();
  let ticks = 0;
  const timer = setInterval(() => {
    ticks += 1;
  }, 10);
  try {
    const started = Date.now();
    const [first, second] = await Promise.all([
      fetchImpl(`${baseUrl}/first`).then((response) => response.text()),
      fetchImpl(`${baseUrl}/second`).then((response) => response.text()),
    ]);
    const elapsed = Date.now() - started;
    assert.equal(first, "/first");
    assert.equal(second, "/second");
    assert.ok(ticks >= 5, `事件循环应保持响应，实际 tick=${ticks}`);
    assert.ok(elapsed < 1200, `两个并发请求不应串行等待，实际 ${elapsed}ms`);
  } finally {
    clearInterval(timer);
    closeNetworkBridge();
    await new Promise((resolve) => server.close(resolve));
  }
});
