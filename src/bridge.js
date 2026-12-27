import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { USER_AGENT } from "./config.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PYFETCH_SCRIPT = path.join(__dirname, "pyfetch.py");
const PYFETCH_WORKER_SCRIPT = path.join(__dirname, "pyfetch_worker.py");

let cachedDetection;

function pythonCandidates() {
  const out = [];
  if (process.env.GVSCRAPER_PYTHON) out.push(process.env.GVSCRAPER_PYTHON);
  if (process.platform === "win32") {
    const local = process.env.LOCALAPPDATA;
    if (local) {
      out.push(path.join(local, "Python", "bin", "python.exe"));
      const programs = path.join(local, "Programs", "Python");
      try {
        for (const name of fs.readdirSync(programs).sort().reverse()) {
          if (name.toLowerCase().startsWith("python")) out.push(path.join(programs, name, "python.exe"));
        }
      } catch {
        // directory not present
      }
    }
  }
  out.push("python3", "python", "py");
  return [...new Set(out)];
}

function checkPython(command) {
  try {
    const result = spawnSync(command, ["-c", "import sys; print(sys.version_info[0])"], {
      encoding: "utf8",
      timeout: 5000,
      windowsHide: true,
    });
    if (result.error || result.status !== 0) return false;
    const major = Number(String(result.stdout || "").trim().split(/\s+/).pop());
    return major >= 3;
  } catch {
    return false;
  }
}

/**
 * 探测可用的本机 Python。它只作为网络传输桥：Node 负责全部解析、数据库与界面逻辑。
 * 在系统代理/Cloudflare 环境下，比 Node 内置 fetch 更接近桌面浏览器的访问结果。
 */
export function detectPython() {
  if (cachedDetection !== undefined) return cachedDetection;
  cachedDetection = null;
  for (const candidate of pythonCandidates()) {
    if (checkPython(candidate)) {
      cachedDetection = candidate;
      break;
    }
  }
  return cachedDetection;
}

function toHeaderObject(headers) {
  if (!headers) return {};
  const result = {};
  if (typeof headers.entries === "function") {
    for (const [key, value] of headers.entries()) result[key] = value;
    return result;
  }
  if (Array.isArray(headers)) {
    for (const [key, value] of headers) result[key] = value;
    return result;
  }
  return { ...headers };
}

function bodyToBase64(body) {
  if (body === undefined || body === null) return null;
  if (typeof body === "string") return Buffer.from(body, "utf8").toString("base64");
  if (Buffer.isBuffer(body)) return body.toString("base64");
  if (ArrayBuffer.isView(body)) return Buffer.from(body.buffer, body.byteOffset, body.byteLength).toString("base64");
  if (body instanceof ArrayBuffer) return Buffer.from(body).toString("base64");
  return Buffer.from(String(body), "utf8").toString("base64");
}

function makeResponse(result) {
  const bytes = Buffer.from(result.body_b64 || "", "base64");
  const headers = new Headers();
  for (const [key, value] of result.headers || []) headers.append(key, value);
  const nullBodyStatus = [101, 204, 205, 304].includes(Number(result.status));
  const response = new Response(nullBodyStatus ? null : bytes, { status: Number(result.status), headers });
  for (const [key, value] of Object.entries({ url: result.url || "", redirected: false })) {
    try {
      Object.defineProperty(response, key, { value, configurable: true });
    } catch {
      // Some runtimes expose a non-configurable getter; url is only diagnostic.
    }
  }
  return response;
}

const pythonWorkers = new Map();

class PythonWorker {
  constructor(python) {
    this.python = python;
    this.child = null;
    this.pending = new Map();
    this.nextId = 1;
  }

  ensure() {
    if (this.child && !this.child.killed && this.child.stdin && !this.child.stdin.destroyed) return;
    const child = spawn(this.python, [PYFETCH_WORKER_SCRIPT], {
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    });
    this.child = child;
    this.nextId = 1;
    const lineReader = readline.createInterface({ input: child.stdout });
    lineReader.on("line", (line) => this.handleLine(line));
    child.stderr.on("data", (chunk) => {
      if (process.env.GVSCRAPER_DEBUG_BRIDGE) console.error(`[bridge worker] ${String(chunk).trim()}`);
    });
    child.on("error", (error) => this.handleExit(child, error));
    child.on("exit", (code, signal) => {
      this.handleExit(child, new Error(`Python 网络桥 worker 已退出（code=${code ?? "null"}, signal=${signal ?? "null"}）`));
    });
    child.stdin.on("error", () => {});
    child.stdout.on("error", () => {});
    this.updateRef();
  }

  updateRef() {
    const child = this.child;
    if (!child) return;
    const keepAlive = this.pending.size > 0;
    for (const handle of [child, child.stdin, child.stdout, child.stderr]) {
      if (!handle || typeof handle.ref !== "function") continue;
      try {
        if (keepAlive) handle.ref();
        else if (typeof handle.unref === "function") handle.unref();
      } catch {}
    }
  }

  handleLine(line) {
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      return;
    }
    const entry = this.pending.get(message?.id);
    if (!entry) return;
    this.pending.delete(message.id);
    clearTimeout(entry.timer);
    this.updateRef();
    if (message.ok) entry.resolve(message);
    else entry.reject(new Error(message.error || "Python 网络桥请求失败"));
  }

  handleExit(child, error) {
    if (this.child !== child) return;
    this.child = null;
    for (const [id, entry] of this.pending) {
      this.pending.delete(id);
      clearTimeout(entry.timer);
      entry.reject(error);
    }
  }

  request(payload) {
    this.ensure();
    const id = this.nextId++;
    const timeoutMs = Math.max(15000, (Number(payload.timeout) + 8) * 1000);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (!this.pending.delete(id)) return;
        this.updateRef();
        reject(new Error(`Python 网络桥请求超时（${Math.round(timeoutMs / 1000)}s）`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      this.updateRef();
      try {
        this.child.stdin.write(`${JSON.stringify({ ...payload, id })}\n`);
      } catch (error) {
        this.pending.delete(id);
        clearTimeout(timer);
        this.updateRef();
        reject(error);
      }
    });
  }

  close() {
    const child = this.child;
    this.child = null;
    for (const [id, entry] of this.pending) {
      this.pending.delete(id);
      clearTimeout(entry.timer);
      entry.reject(new Error("Python 网络桥已关闭"));
    }
    if (child) {
      try {
        child.stdin.end();
      } catch {}
      try {
        child.kill();
      } catch {}
    }
  }
}

function getPythonWorker(python) {
  let worker = pythonWorkers.get(python);
  if (!worker) {
    worker = new PythonWorker(python);
    pythonWorkers.set(python, worker);
  }
  return worker;
}

export function closeNetworkBridge() {
  for (const worker of pythonWorkers.values()) worker.close();
  pythonWorkers.clear();
}

process.once("exit", () => {
  for (const worker of pythonWorkers.values()) worker.close();
});

/** 用本机 Python 标准库执行一次 HTTP 请求，返回标准 Web Response 兼容对象。 */
export async function pythonFetch(python, url, options = {}) {
  const method = String(options.method || "GET").toUpperCase();
  const headers = toHeaderObject(options.headers);
  if (!Object.keys(headers).some((key) => key.toLowerCase() === "user-agent")) headers["User-Agent"] = USER_AGENT;
  if (!Object.keys(headers).some((key) => key.toLowerCase() === "accept-language")) headers["Accept-Language"] = "ja,en;q=0.8";
  const payload = {
    url: String(url),
    method,
    headers,
    body_b64: bodyToBase64(options.body),
    redirect: options.redirect === "manual" ? "manual" : "follow",
    timeout: Number(options.timeoutSec) > 0 ? Number(options.timeoutSec) : 25,
  };
  const started = Date.now();
  const result = await getPythonWorker(python).request(payload);
  if (!result.ok) throw new Error(result.error || "网络请求失败");
  if (process.env.GVSCRAPER_DEBUG_BRIDGE) {
    console.error(`[bridge] ${method} ${url} → ${result.status} (${Date.now() - started}ms)`);
  }
  return makeResponse(result);
}

let cachedFetch;

/**
 * 返回统一 fetch 实现：检测到 Python 时优先使用本机桥（系统代理友好），否则退回 Node 原生 fetch。
 */
export function getUniversalFetch() {
  if (cachedFetch) return cachedFetch;
  const python = detectPython();
  if (python) {
    const bridge = (url, options) => pythonFetch(python, url, options || {});
    bridge.__bridge = "python";
    bridge.__python = python;
    cachedFetch = bridge;
  } else {
    cachedFetch = globalThis.fetch.bind(globalThis);
    cachedFetch.__bridge = "native";
  }
  return cachedFetch;
}

export function networkBridgeInfo() {
  const fn = getUniversalFetch();
  return { kind: fn.__bridge || "native", python: fn.__python || null };
}
