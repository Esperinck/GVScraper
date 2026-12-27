import { USER_AGENT } from "./config.js";

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class PoliteHttp {
  constructor({ fetchImpl = globalThis.fetch, delayMs = 900, timeoutMs = 20000, userAgent = USER_AGENT } = {}) {
    this.fetchImpl = fetchImpl;
    this.delayMs = delayMs;
    this.timeoutMs = timeoutMs;
    this.userAgent = userAgent;
    this.hosts = new Map();
  }

  async _schedule(url, fn, delayOverride) {
    let host = "default";
    try {
      host = new URL(url).host;
    } catch {
      // keep default
    }
    const slot = this.hosts.get(host) || { tail: Promise.resolve(), last: 0 };
    const delay = delayOverride ?? this.delayMs;
    const run = slot.tail.then(async () => {
      const wait = Math.max(0, slot.last + delay - Date.now());
      if (wait > 0) await sleep(wait);
      slot.last = Date.now();
      return fn();
    });
    slot.tail = run.catch(() => {});
    this.hosts.set(host, slot);
    return run;
  }

  async request(
    url,
    { method = "GET", headers = {}, body, timeoutMs, delayMs, retries = 1, redirect = "follow", bypassQueue = false } = {},
  ) {
    const doRequest = async () => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs ?? this.timeoutMs);
      try {
        const response = await this.fetchImpl(url, {
          method,
          headers: {
            "User-Agent": this.userAgent,
            "Accept-Language": "ja,en;q=0.8",
            ...headers,
          },
          body,
          redirect,
          signal: controller.signal,
        });
        return response;
      } finally {
        clearTimeout(timer);
      }
    };
    if (bypassQueue) return doRequest();
    return this._schedule(
      url,
      async () => {
        let lastError;
        const attempts = method === "GET" ? Math.max(0, retries) + 1 : 1;
        for (let attempt = 0; attempt < attempts; attempt += 1) {
          try {
            const response = await doRequest();
            if (response.status >= 500 && attempt + 1 < attempts) {
              await sleep(400 * (attempt + 1));
              continue;
            }
            return response;
          } catch (error) {
            lastError = error;
            if (attempt + 1 < attempts) {
              await sleep(400 * (attempt + 1));
              continue;
            }
            throw lastError;
          }
        }
        throw lastError;
      },
      delayMs,
    );
  }

  async text(url, options = {}) {
    const response = await this.request(url, options);
    const text = await response.text();
    if (!response.ok) {
      throw new Error(`HTTP ${response.status} ${response.statusText || ""} @ ${url}`.trim());
    }
    return { text, status: response.status, url: response.url || url, contentType: response.headers.get("content-type") || "" };
  }

  async buffer(url, { maxBytes = 12 * 1024 * 1024, ...options } = {}) {
    const response = await this.request(url, options);
    if (!response.ok) {
      throw new Error(`HTTP ${response.status} ${response.statusText || ""} @ ${url}`.trim());
    }
    const declared = Number(response.headers.get("content-length") || 0);
    if (declared && declared > maxBytes) throw new Error(`图片超过大小限制 (${declared} bytes)`);
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length > maxBytes) throw new Error(`图片超过大小限制 (${bytes.length} bytes)`);
    return {
      buffer: bytes,
      contentType: (response.headers.get("content-type") || "application/octet-stream").split(";")[0].trim().toLowerCase(),
      finalUrl: response.url || url,
      status: response.status,
    };
  }
}
