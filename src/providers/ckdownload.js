// CK DOWNLOAD（www.ck-download.com）COAT 官方配信站适配器。
// 搜索：GET /product/result?only_nm=1&kw_opt=1&kw=<关键词>；
// 详情：GET /product/detail/<数字ID>。
// 公开页面含 DVD 标题、产品编号、厂牌、厂商、时长、发售日、简介、出演模型与分类。

export const info = Object.freeze({
  id: "ck_download",
  name: "CK DOWNLOAD",
  homepage: "https://www.ck-download.com/",
  description: "CK DOWNLOAD（COAT 官方配信站）：按标题/关键词检索，读取 DVD 标题、产品编号、厂牌、厂商、时长、发售日、简介、演员与分类。",
  mode: "按需查询",
  kind: "official",
  hosts: Object.freeze(["www.ck-download.com", "ck-download.com"]),
  imageHosts: Object.freeze(["www.ck-download.com", "ck-download.com", "img.ck-download.com"]),
  codePrefixes: Object.freeze(["WEBS"]),
  titleKeywords: Object.freeze(["BACK SNIPER", "COAT", "COAT WEST", "KURATATSU", "CK DOWNLOAD"]),
});

const DEFAULT_BASE_URL = "https://www.ck-download.com/";
const DEFAULT_DELAY_MS = 700;
const DEFAULT_TIMEOUT_MS = 30000;
const DEFAULT_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const ALLOWED_HOSTS = new Set(info.hosts);
const MAX_DETAIL_FETCH = 6;

const NAMED_ENTITIES = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  copy: "©",
  reg: "®",
  trade: "™",
  yen: "¥",
  middot: "·",
  hellip: "…",
  mdash: "—",
  ndash: "–",
  laquo: "«",
  raquo: "»",
};

function decodeEntities(value) {
  return String(value ?? "").replace(/&(?:#(\d+)|#[xX]([0-9a-fA-F]+)|([a-zA-Z][a-zA-Z0-9]+));/g, (whole, dec, hex, name) => {
    if (dec !== undefined || hex !== undefined) {
      const cp = Number.parseInt(dec !== undefined ? dec : hex, dec !== undefined ? 10 : 16);
      try {
        return String.fromCodePoint(cp);
      } catch {
        return whole;
      }
    }
    return NAMED_ENTITIES[name] ?? whole;
  });
}

function textOf(fragment) {
  return decodeEntities(
    String(fragment ?? "")
      .replace(/<!--[\s\S]*?-->/g, " ")
      .replace(/<(script|style|noscript)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, " ")
      .replace(/<br\s*\/?>/gi, " ")
      .replace(/<[^>]*>/g, " "),
  )
    .replace(/\u00a0/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function fragmentText(fragment) {
  return decodeEntities(
    String(fragment ?? "")
      .replace(/<!--[\s\S]*?-->/g, "")
      .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, "")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/(?:p|div|li)\s*>/gi, "\n")
      .replace(/<[^>]*>/g, ""),
  )
    .replace(/\u00a0/g, " ")
    .split(/\r?\n/)
    .map((line) => line.replace(/[ \t]+/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function normalizeBaseUrl(value) {
  const url = new URL(value === undefined || value === null || value === "" ? DEFAULT_BASE_URL : String(value));
  if (!["http:", "https:"].includes(url.protocol) || !ALLOWED_HOSTS.has(url.hostname.toLowerCase())) {
    throw new Error("CK DOWNLOAD 仅支持 ck-download.com");
  }
  url.pathname = "/";
  url.search = "";
  url.hash = "";
  return url.href;
}

export function supportsUrl(url) {
  try {
    const parsed = url instanceof URL ? url : new URL(String(url));
    return (
      ["http:", "https:"].includes(parsed.protocol) &&
      ALLOWED_HOSTS.has(parsed.hostname.toLowerCase()) &&
      /\/product\/detail\/\d+\/?$/i.test(parsed.pathname)
    );
  } catch {
    return false;
  }
}

function searchUrl(keyword, baseUrl, titleOnly = true) {
  const url = new URL("/product/result", baseUrl);
  url.searchParams.set("only_nm", titleOnly ? "1" : "0");
  url.searchParams.set("kw_opt", "1");
  url.searchParams.set("kw", String(keyword));
  return url.href;
}

function detailUrl(id, baseUrl) {
  return new URL(`/product/detail/${id}`, baseUrl).href;
}

export function extractSearchCards(html, baseUrl = DEFAULT_BASE_URL) {
  const list = /<ul\b[^>]*class=["'][^"']*\btitle_list\b[^"']*["'][^>]*>([\s\S]*?)<\/ul>/i.exec(String(html ?? ""))?.[1] || "";
  const cards = [];
  const seen = new Set();
  for (const match of list.matchAll(/<li\b[^>]*>[\s\S]*?<a\b[^>]*href=["']([^"']*\/product\/detail\/(\d+)[^"']*)["'][^>]*>([\s\S]*?)<\/a>[\s\S]*?<\/li>/gi)) {
    const id = match[2];
    if (!id || seen.has(id)) continue;
    const inner = match[3];
    const title = textOf(/<h4\b[^>]*>([\s\S]*?)<\/h4>/i.exec(inner)?.[1] || "");
    if (!title) continue;
    const date = textOf(/<div\b[^>]*class=["'][^"']*\bdate\b[^"']*["'][^>]*>([\s\S]*?)<\/div>/i.exec(inner)?.[1] || "");
    seen.add(id);
    cards.push({ id, title, date, url: detailUrl(id, baseUrl) });
  }
  return cards;
}

function extractFields(html) {
  const fields = {};
  for (const match of String(html ?? "").matchAll(/<th\b[^>]*>([\s\S]*?)<\/th>\s*<td\b[^>]*>([\s\S]*?)<\/td>/gi)) {
    const name = textOf(match[1]);
    if (name) fields[name] = match[2];
  }
  return fields;
}

function fieldText(fields, name) {
  return textOf(fields[name] || "");
}

function parseRuntime(value) {
  const match = /(?:(\d+):)?(\d{1,2}):(\d{2})/.exec(String(value ?? ""));
  if (!match) return null;
  return Number(match[1] || 0) * 60 + Number(match[2]);
}

function parseDate(value) {
  const match = /(\d{4})[.\-/](\d{1,2})[.\-/](\d{1,2})/.exec(String(value ?? ""));
  if (!match) return null;
  return `${match[1]}-${match[2].padStart(2, "0")}-${match[3].padStart(2, "0")}`;
}

function categoryActorsAndTags(html) {
  const actors = [];
  const tags = [];
  for (const block of String(html ?? "").matchAll(/<li\b[^>]*>[\s\S]*?<strong>([\s\S]*?)<\/strong>[\s\S]*?<div\b[^>]*class=["'][^"']*\bitem\b[^"']*["'][^>]*>([\s\S]*?)<\/div>[\s\S]*?<\/li>/gi)) {
    const kind = textOf(block[1]);
    for (const anchor of String(block[2]).matchAll(/<a\b[^>]*>([\s\S]*?)<\/a>/gi)) {
      const value = textOf(anchor[1]);
      if (!value) continue;
      if (kind.includes("出演モデル")) {
        if (!actors.includes(value)) actors.push(value);
      } else if (!tags.includes(value)) {
        tags.push(value);
      }
    }
  }
  return { actors, tags };
}

function isPlaceholderImage(src) {
  return (
    !src ||
    /(?:no_image|img_invis|img_login_samplemovie|btn_|banner|logo|favicon|\/design\/|\/images\/common\/|\/user_data\/)/i.test(src)
  );
}

function extractDetailImages(html, baseUrl) {
  const raw = String(html ?? "");
  const contentStart = raw.search(/<div\b[^>]*id=["']Contents["'][^>]*>/i);
  const content = contentStart >= 0 ? raw.slice(contentStart) : raw;
  const includeAt = content.search(/<div\b[^>]*id=["']include_title["'][^>]*>/i);
  const hero = includeAt > 0 ? content.slice(0, includeAt) : content;
  const images = [];
  for (const match of hero.matchAll(/<img\b[^>]*>/gi)) {
    const tag = match[0];
    const src =
      /(?:^|\s)data-src\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1] ||
      /(?:^|\s)data-original\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1] ||
      /(?:^|\s)src\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1] ||
      "";
    if (isPlaceholderImage(src)) continue;
    try {
      const url = new URL(decodeEntities(src), baseUrl).href;
      if (!images.includes(url)) images.push(url);
    } catch {}
  }
  return images;
}

export function parseDetail(html, pageUrl = "", baseUrl = DEFAULT_BASE_URL) {
  const productId = /\/product\/detail\/(\d+)/i.exec(String(pageUrl))?.[1] || "";
  const contentStart = String(html ?? "").search(/<div\b[^>]*id=["']Contents["'][^>]*>/i);
  const contentHtml = contentStart >= 0 ? String(html).slice(contentStart) : String(html ?? "");
  const title = textOf(/<h3\b[^>]*>([\s\S]*?)<\/h3>/i.exec(contentHtml)?.[1] || "") || `CK DOWNLOAD #${productId}`;
  const fields = extractFields(contentHtml);
  const productNumber = fieldText(fields, "プロダクトナンバー");
  const maker = fieldText(fields, "メーカー");
  const label = fieldText(fields, "レーベル");
  const runtime = parseRuntime(fieldText(fields, "再生時間"));
  const dateText = textOf(/<div\b[^>]*class=["'][^"']*\bdate\b[^"']*["'][^>]*>([\s\S]*?)<\/div>/i.exec(String(html ?? ""))?.[1] || "");
  const plot = fragmentText(/<div\b[^>]*class=["'][^"']*\bintro_text\b[^"']*["'][^>]*>([\s\S]*?)<\/div>/i.exec(String(html ?? ""))?.[1] || "");
  const { actors, tags } = categoryActorsAndTags(html);
  const images = extractDetailImages(html, baseUrl);
  return {
    source: info.id,
    sourceName: info.name,
    externalId: productNumber || (productId ? `ck_download:${productId}` : pageUrl),
    sourceUrl: pageUrl,
    code: productNumber,
    title,
    originalTitle: title,
    plot,
    releaseDate: parseDate(dateText),
    runtime,
    studio: maker,
    label,
    series: "",
    director: "",
    rating: null,
    coverUrl: images[0] || "",
    fanartUrl: images[1] || "",
    sampleImages: images.slice(1),
    actors: actors.map((name) => ({ name })),
    tags,
    raw: {
      productId: productId || null,
      productNumber: productNumber || null,
      detailUrl: pageUrl,
    },
  };
}

function normalizeLimit(value) {
  if (value === undefined) return 8;
  const number = Number(value);
  if (Number.isNaN(number) || number <= 0) return 0;
  return Number.isFinite(number) ? Math.min(MAX_DETAIL_FETCH, Math.floor(number)) : MAX_DETAIL_FETCH;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function createProvider(options = {}) {
  const opts = options && typeof options === "object" ? options : {};
  const baseUrl = normalizeBaseUrl(opts.baseUrl);
  const delayMs = opts.delayMs === undefined ? DEFAULT_DELAY_MS : Number(opts.delayMs);
  if (!Number.isFinite(delayMs) || delayMs < 0) throw new RangeError("CK DOWNLOAD 的 delayMs 必须是非负数字");
  const timeoutMs = opts.timeoutMs === undefined ? DEFAULT_TIMEOUT_MS : Number(opts.timeoutMs);
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) throw new RangeError("CK DOWNLOAD 的 timeoutMs 必须是正数");
  const fetchImpl = opts.fetchImpl === undefined ? globalThis.fetch : opts.fetchImpl;
  if (typeof fetchImpl !== "function") throw new TypeError("CK DOWNLOAD 需要可用的 fetchImpl");
  const userAgent = opts.userAgent === undefined || opts.userAgent === null ? DEFAULT_USER_AGENT : String(opts.userAgent);
  const loginId = String(opts.loginId ?? "").trim();
  const password = String(opts.password ?? "");
  const cache =
    opts.cache && typeof opts.cache.get === "function" && typeof opts.cache.set === "function" ? opts.cache : new Map();
  let queue = Promise.resolve();
  let lastFinishedAt = null;
  const authTag = loginId ? `auth:${loginId}` : "anon";
  const cacheKey = (kind, id) => `ck_download:${baseUrl}:${authTag}:${kind}:${id}`;
  let cookieJar = new Map();
  let loggedIn = false;
  let loginPromise = null;
  const savedSession = loginId && password ? cache.get(cacheKey("session", "auth")) : null;
  if (savedSession && typeof savedSession === "object" && savedSession.cookies) {
    for (const [name, value] of Object.entries(savedSession.cookies)) cookieJar.set(name, value);
    loggedIn = true;
  }

  function cookieHeader() {
    return [...cookieJar.entries()].map(([name, value]) => `${name}=${value}`).join("; ");
  }

  function saveSession() {
    if (!loginId) return;
    cache.set(cacheKey("session", "auth"), { cookies: Object.fromEntries(cookieJar), at: Date.now() });
  }

  function storeCookies(response) {
    const headers = response?.headers;
    if (!headers) return;
    const lines =
      typeof headers.getSetCookie === "function"
        ? headers.getSetCookie()
        : String(headers.get("set-cookie") || "")
            .split(/,\s*(?=[^;=]+=)/)
            .filter(Boolean);
    let changed = false;
    for (const line of lines || []) {
      const first = String(line).split(";")[0];
      const eq = first.indexOf("=");
      if (eq <= 0) continue;
      const name = first.slice(0, eq).trim();
      const value = first.slice(eq + 1).trim();
      if (!name) continue;
      if (value) cookieJar.set(name, value);
      else cookieJar.delete(name);
      changed = true;
    }
    if (changed) saveSession();
  }

  async function fetchRaw(url, init = {}) {
    const headers = {
      "User-Agent": userAgent,
      "Accept-Language": "ja,en;q=0.8",
      ...(init.headers || {}),
    };
    const cookie = cookieHeader();
    if (cookie) headers.Cookie = cookie;
    const response = await fetchImpl(url, {
      redirect: "follow",
      ...init,
      headers,
      signal: AbortSignal.timeout(timeoutMs),
    });
    storeCookies(response);
    return response;
  }

  async function ensureLogin(force = false) {
    if (!loginId || !password) return false;
    if (loggedIn && !force) return true;
    if (!loginPromise) {
      loginPromise = (async () => {
        if (force) {
          cookieJar.clear();
          loggedIn = false;
        }
        const response = await fetchRaw(new URL("/user/login", baseUrl).href, {
          method: "POST",
          headers: {
            Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
            "Content-Type": "application/x-www-form-urlencoded",
          },
          body: new URLSearchParams({
            login_id: loginId,
            password_hash: password,
            auto_login: "0",
          }).toString(),
          redirect: "manual",
        });
        if (response.status >= 300 && response.status < 400) {
          loggedIn = true;
          saveSession();
          return true;
        }
        const text = await response.text();
        if (/ログインIDまたはパスワードが異なります|パスワードが異なります/.test(text)) {
          loggedIn = false;
          throw new Error("CK DOWNLOAD 登录失败：登录 ID 或密码错误");
        }
        if (/id=["']LoginForm["']/i.test(text)) {
          loggedIn = false;
          throw new Error("CK DOWNLOAD 登录失败：登录后仍停在登录页");
        }
        loggedIn = true;
        saveSession();
        return true;
      })().finally(() => {
        loginPromise = null;
      });
    }
    return loginPromise;
  }

  async function request(url) {
    const run = queue.then(async () => {
      if (lastFinishedAt !== null) {
        const remaining = delayMs - (performance.now() - lastFinishedAt);
        if (remaining > 0) await sleep(remaining);
      }
      try {
        for (let attempt = 0; attempt < 2; attempt += 1) {
          if (loginId && password) await ensureLogin(attempt > 0);
          const response = await fetchRaw(url, {
            method: "GET",
            headers: {
              Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
            },
          });
          if (!response || typeof response.text !== "function") throw new Error("CK DOWNLOAD 请求失败：响应无效");
          if (response.ok === false || response.status < 200 || response.status >= 300) {
            const error = new Error(`CK DOWNLOAD 请求失败：HTTP ${response.status}${response.statusText ? ` ${response.statusText}` : ""}`);
            error.status = response.status;
            throw error;
          }
          const text = await response.text();
          if (
            attempt === 0 &&
            loginId &&
            password &&
            !/\/user\/login(?:\?|$)/i.test(url) &&
            /id=["']LoginForm["']/i.test(text)
          ) {
            loggedIn = false;
            cookieJar.clear();
            continue;
          }
          return text;
        }
        return "";
      } finally {
        lastFinishedAt = performance.now();
      }
    });
    queue = run.then(() => undefined, () => undefined);
    return run;
  }

  async function fetchDetail(ref) {
    let url = "";
    if (ref instanceof URL) url = ref.href;
    else if (typeof ref === "string" && /^https?:\/\//i.test(ref)) url = ref;
    else {
      const query = String(typeof ref === "object" && ref ? ref.externalId || ref.productId || ref.code || "" : ref || "").trim();
      if (!query) throw new Error("无效的 CK DOWNLOAD 商品引用");
      if (/^\d+$/.test(query) || /^ck_download:\d+$/i.test(query)) {
        url = detailUrl(query.replace(/^ck_download:/i, ""), baseUrl);
      } else {
        const found = await search(query, { limit: 1 });
        if (found[0]) return found[0];
        throw new Error(`CK DOWNLOAD 未找到商品：${query}`);
      }
    }
    if (!supportsUrl(url)) throw new Error("仅支持 ck-download.com 的 /product/detail/<id> 页面");
    const id = /\/product\/detail\/(\d+)/i.exec(url)?.[1] || "";
    const key = cacheKey("detail", id || url);
    const cached = cache.get(key);
    if (cached) return { ...cached };
    const html = await request(url);
    const work = parseDetail(html, url, baseUrl);
    cache.set(key, work);
    return { ...work };
  }

  async function search(query, searchOptions = {}) {
    const keyword = String(query ?? "").trim();
    const max = normalizeLimit(searchOptions.limit);
    if (!keyword || max === 0) return [];
    const key = cacheKey("search", keyword);
    const cached = cache.get(key);
    if (Array.isArray(cached)) return cached.slice(0, max).map((item) => ({ ...item }));
    let html = await request(searchUrl(keyword, baseUrl, true));
    let cards = extractSearchCards(html, baseUrl);
    if (!cards.length) {
      html = await request(searchUrl(keyword, baseUrl, false));
      cards = extractSearchCards(html, baseUrl);
    }
    const works = [];
    for (const card of cards.slice(0, Math.min(max, MAX_DETAIL_FETCH))) {
      try {
        works.push(await fetchDetail(card.url));
      } catch (error) {
        works.push({
          source: info.id,
          sourceName: info.name,
          externalId: `ck_download:${card.id}`,
          sourceUrl: card.url,
          code: "",
          title: card.title,
          originalTitle: card.title,
          plot: "",
          releaseDate: parseDate(card.date),
          runtime: null,
          studio: "",
          label: "",
          series: "",
          director: "",
          rating: null,
          coverUrl: "",
          fanartUrl: "",
          sampleImages: [],
          actors: [],
          tags: [],
          raw: { productId: card.id, detailUrl: card.url, detailFailed: true },
        });
      }
    }
    cache.set(key, works);
    return works.slice(0, max);
  }

  async function getAuthHeaders() {
    if (!loginId || !password) return {};
    await ensureLogin();
    const cookie = cookieHeader();
    return cookie ? { Cookie: cookie } : {};
  }

  return { info, supportsUrl, search, fetchDetail, getAuthHeaders };
}
