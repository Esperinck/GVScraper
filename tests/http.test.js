import test from "node:test";
import assert from "node:assert/strict";
import { PoliteHttp } from "../src/http.js";

test("PoliteHttp bypassQueue 可让同一域名的并发图片请求并行", async () => {
  let active = 0;
  let maxActive = 0;
  const fetchImpl = async () => {
    active += 1;
    maxActive = Math.max(maxActive, active);
    await new Promise((resolve) => setTimeout(resolve, 60));
    active -= 1;
    return new Response(new Uint8Array([0xff, 0xd8, 0xff]), {
      status: 200,
      headers: { "Content-Type": "image/jpeg" },
    });
  };
  const http = new PoliteHttp({ delayMs: 0, fetchImpl });
  const results = await Promise.all([
    http.buffer("https://example.com/a.jpg", { bypassQueue: true }),
    http.buffer("https://example.com/b.jpg", { bypassQueue: true }),
  ]);
  assert.equal(results.length, 2);
  assert.equal(maxActive, 2);
});

test("PoliteHttp 默认仍按主机串行限速", async () => {
  let active = 0;
  let maxActive = 0;
  const fetchImpl = async () => {
    active += 1;
    maxActive = Math.max(maxActive, active);
    await new Promise((resolve) => setTimeout(resolve, 50));
    active -= 1;
    return new Response("ok", { status: 200, headers: { "Content-Type": "text/plain" } });
  };
  const http = new PoliteHttp({ delayMs: 0, fetchImpl });
  await Promise.all([http.text("https://example.com/a"), http.text("https://example.com/b")]);
  assert.equal(maxActive, 1);
});
