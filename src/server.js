import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createApp } from "./app.js";
import { closeNetworkBridge } from "./bridge.js";
import { VERSION } from "./config.js";
import { isLoopbackHostname, listLanAddresses } from "./network.js";

function openInBrowser(url) {
  if (process.env.GVSCRAPER_NO_OPEN === "1") return;
  try {
    let child;
    if (process.platform === "win32") {
      child = spawn("cmd.exe", ["/c", "start", "", url], { detached: true, stdio: "ignore", windowsHide: true });
    } else if (process.platform === "darwin") {
      child = spawn("open", [url], { detached: true, stdio: "ignore" });
    } else {
      child = spawn("xdg-open", [url], { detached: true, stdio: "ignore" });
    }
    child.on("error", () => {});
    child.unref();
  } catch {
    // 无法自动打开时，用户可手动访问终端打印的地址。
  }
}

export async function startServer({
  port,
  host,
  dataDir,
  openBrowser = true,
  quiet = false,
  readyFile,
} = {}) {
  // 命令行/环境变量指定的 host 优先；否则按“局域网访问”设置决定监听 0.0.0.0 或仅本机。
  const explicitHost = String(host || process.env.HOST || "").trim();
  const forcedLan = Boolean(explicitHost) && !isLoopbackHostname(explicitHost);
  const app = createApp({ dataDir, lanAccess: forcedLan });
  const settings = app.service.getSettings();
  const bindHost = explicitHost || (settings.lanAccess === true ? "0.0.0.0" : "127.0.0.1");
  let requestedPort;
  if (port !== undefined && port !== null && port !== "") requestedPort = Number(port);
  else if (process.env.PORT !== undefined && process.env.PORT !== "") requestedPort = Number(process.env.PORT);
  else {
    const configuredPort = Number(settings.localPort);
    requestedPort = Number.isInteger(configuredPort) && configuredPort >= 1024 && configuredPort <= 65535 ? configuredPort : 8765;
  }
  if (!Number.isInteger(requestedPort) || requestedPort < 0 || requestedPort > 65535) {
    app.close();
    throw new Error(`端口无效：${requestedPort}`);
  }
  const server = http.createServer(app.handler);
  const tryListen = (candidatePort) =>
    new Promise((resolve, reject) => {
      const onError = (error) => {
        server.off("listening", onListening);
        reject(error);
      };
      const onListening = () => {
        server.off("error", onError);
        resolve();
      };
      server.once("error", onError);
      server.once("listening", onListening);
      server.listen(candidatePort, bindHost);
    });

  let actualPort = requestedPort;
  let started = false;
  for (let attempt = 0; attempt <= (requestedPort > 0 ? 10 : 0); attempt += 1) {
    try {
      await tryListen(actualPort);
      started = true;
      break;
    } catch (error) {
      if (error.code === "EADDRINUSE" && attempt < 10) {
        actualPort += 1;
        continue;
      }
      app.close();
      throw error;
    }
  }
  if (!started) {
    app.close();
    throw new Error("无法找到可用端口");
  }
  const address = server.address();
  const finalPort = typeof address === "object" && address ? address.port : actualPort;
  const url = `http://${bindHost === "0.0.0.0" ? "127.0.0.1" : bindHost}:${finalPort}`;
  if (readyFile) {
    try {
      const target = path.resolve(readyFile);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(
        target,
        JSON.stringify({ url, port: finalPort, pid: process.pid, dataDir: app.paths.dataDir }),
        "utf8",
      );
    } catch {
      // 托盘启动器读不到就绪文件时会超时并提示。
    }
  }
  if (!quiet) {
    console.log("");
    console.log("  GVScraper 已启动");
    console.log(`  界面地址: ${url}`);
    if (bindHost === "0.0.0.0" || bindHost === "::") {
      const lanUrls = listLanAddresses().map((address) => `http://${address}:${finalPort}`);
      console.log(`  局域网地址: ${lanUrls.length ? lanUrls.join("  ") : "未检测到局域网 IPv4 地址"}`);
    }
    console.log(`  数据目录: ${app.paths.dataDir}`);
    const net = app.service.dashboard().network;
    console.log(`  网络通道: ${net.kind === "python" ? "本机 Python 桥（系统代理友好）" : "Node 原生 fetch"}`);
    console.log("  按 Ctrl+C 退出");
    console.log("");
  }
  if (openBrowser) openInBrowser(url);
  return {
    app,
    server,
    url,
    port: finalPort,
    async close() {
      if (server.listening) await new Promise((resolve) => server.close(() => resolve()));
      app.close();
      closeNetworkBridge();
    },
  };
}

function parseCliArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--no-open") out.openBrowser = false;
    else if (arg === "--port" && argv[i + 1]) out.port = Number(argv[++i]);
    else if (arg.startsWith("--port=")) out.port = Number(arg.slice(7));
    else if (arg === "--host" && argv[i + 1]) out.host = argv[++i];
    else if (arg === "--data-dir" && argv[i + 1]) out.dataDir = argv[++i];
    else if (arg.startsWith("--data-dir=")) out.dataDir = arg.slice(11);
    else if (arg === "--quiet") out.quiet = true;
    else if (arg === "--ready-file" && argv[i + 1]) out.readyFile = argv[++i];
    else if (arg.startsWith("--ready-file=")) out.readyFile = arg.slice(13);
  }
  return out;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const cli = parseCliArgs(process.argv.slice(2));
  startServer({ ...cli, quiet: cli.quiet || false })
    .then((instance) => {
      let closing = false;
      const shutdown = async () => {
        if (closing) return;
        closing = true;
        try {
          await instance.close();
        } catch {
          // ignore
        }
        process.exit(0);
      };
      process.on("SIGINT", shutdown);
      process.on("SIGTERM", shutdown);
    })
    .catch((error) => {
      console.error(`GVScraper 启动失败：${error.message || error}`);
      process.exitCode = 1;
    });
}
