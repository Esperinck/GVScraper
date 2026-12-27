import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import fsp from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { createApp } from "../src/app.js";
import { startServer } from "../src/server.js";
import { isAllowedLanHostname } from "../src/network.js";

function request(port, { method = "GET", path: target = "/", headers = {}, body = null } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, method, path: target, headers }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => resolve({ status: res.statusCode, text: Buffer.concat(chunks).toString("utf8") }));
    });
    req.on("error", reject);
    if (body) req.write(body);
    req.end();
  });
}

async function listen(app) {
  const server = http.createServer(app.handler);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { server, port: server.address().port };
}

test("局域网 Host 白名单：IP 字面量与内网主机名允许，公网域名拒绝", () => {
  assert.equal(isAllowedLanHostname("localhost"), true);
  assert.equal(isAllowedLanHostname("192.168.1.20"), true);
  assert.equal(isAllowedLanHostname("10.0.0.8"), true);
  assert.equal(isAllowedLanHostname("mypc"), true);
  assert.equal(isAllowedLanHostname("mypc.local"), true);
  assert.equal(isAllowedLanHostname("evil.example.com"), false);
  assert.equal(isAllowedLanHostname("rebind.attacker.test"), false);
});

test("局域网访问关闭时拒绝非回环 Host 的写请求；开启后同源写请求可用", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gvscraper-lan-"));
  const body = JSON.stringify({ translateTags: true });
  try {
    const off = createApp({ dataDir: path.join(tmp, "off") });
    const offServer = await listen(off);
    try {
      const host = `192.168.1.50:${offServer.port}`;
      const res = await request(offServer.port, {
        method: "PUT",
        path: "/api/settings",
        headers: {
          Host: host,
          Origin: `http://${host}`,
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(body),
        },
        body,
      });
      assert.equal(res.status, 403);
      assert.match(res.text, /FORBIDDEN_HOST/);
    } finally {
      await new Promise((resolve) => offServer.server.close(resolve));
      off.close();
    }

    const on = createApp({ dataDir: path.join(tmp, "on"), lanAccess: true });
    const onServer = await listen(on);
    try {
      const host = `192.168.1.50:${onServer.port}`;
      const ok = await request(onServer.port, {
        method: "PUT",
        path: "/api/settings",
        headers: {
          Host: host,
          Origin: `http://${host}`,
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(body),
        },
        body,
      });
      assert.equal(ok.status, 200, ok.text);

      const crossSite = await request(onServer.port, {
        method: "PUT",
        path: "/api/settings",
        headers: {
          Host: host,
          Origin: "http://evil.example.com",
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(body),
        },
        body,
      });
      assert.equal(crossSite.status, 403);
      assert.match(crossSite.text, /CROSS_ORIGIN_BLOCKED/);

      const rebind = await request(onServer.port, {
        method: "PUT",
        path: "/api/settings",
        headers: {
          Host: `evil.example.com:${onServer.port}`,
          Origin: `http://evil.example.com:${onServer.port}`,
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(body),
        },
        body,
      });
      assert.equal(rebind.status, 403);
      assert.match(rebind.text, /FORBIDDEN_HOST/);
    } finally {
      await new Promise((resolve) => onServer.server.close(resolve));
      on.close();
    }
  } finally {
    await fsp.rm(tmp, { recursive: true, force: true });
  }
});

test("设置开关保存并在 /api/health 提供局域网访问信息", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gvscraper-lan-health-"));
  const app = createApp({ dataDir: path.join(tmp, "data") });
  const server = await listen(app);
  try {
    app.service.updateSettings({ lanAccess: true });
    const res = await request(server.port, { path: "/api/health" });
    assert.equal(res.status, 200);
    const data = JSON.parse(res.text);
    assert.equal(data.lanAccess, true);
    assert.ok(Array.isArray(data.lanAddresses));
    assert.equal(typeof data.localPort, "number");
  } finally {
    await new Promise((resolve) => server.server.close(resolve));
    app.close();
    await fsp.rm(tmp, { recursive: true, force: true });
  }
});

test("startServer 在开启局域网访问时监听 0.0.0.0", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gvscraper-lan-bind-"));
  const dataDir = path.join(tmp, "data");
  const previousHost = process.env.HOST;
  delete process.env.HOST;
  try {
    const probe = createApp({ dataDir });
    probe.service.updateSettings({ lanAccess: true });
    probe.close();

    const instance = await startServer({ dataDir, port: 0, openBrowser: false, quiet: true });
    try {
      assert.equal(instance.server.address().address, "0.0.0.0");
      assert.match(instance.url, /^http:\/\/127\.0\.0\.1:\d+$/);
    } finally {
      await instance.close();
    }
  } finally {
    if (previousHost !== undefined) process.env.HOST = previousHost;
    await fsp.rm(tmp, { recursive: true, force: true });
  }
});
