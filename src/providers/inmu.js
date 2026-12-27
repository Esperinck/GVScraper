// 真夏の夜の淫夢Wiki（wiki.yjsnpi.nu）数据源。
// 该站是 MediaWiki：REST 搜索作品/人物页，作品页使用「本編」模板记录品番、厂牌、发售日、时长、出演者等。

export const info = Object.freeze({
  id: "inmu_wiki",
  name: "真夏の夜の淫夢Wiki",
  homepage: "https://wiki.yjsnpi.nu/",
  description: "真夏の夜の淫夢Wiki：MediaWiki 作品页数据，可补充旧作、品番、厂牌、出演者、发售日与 DVD 图片。",
  mode: "按需查询",
  kind: "database",
  hosts: Object.freeze(["wiki.yjsnpi.nu"]),
  codePrefixes: Object.freeze([]),
  titleKeywords: Object.freeze([]),
});

const DEFAULT_BASE_URL = "https://wiki.yjsnpi.nu/";
const DEFAULT_DELAY_MS = 500;
const DEFAULT_TIMEOUT_MS = 30000;
const DEFAULT_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const ALLOWED_HOSTS = new Set(info.hosts);

function normalizeBaseUrl(value) {
  const url = new URL(value === undefined || value === null || value === "" ? DEFAULT_BASE_URL : String(value));
  if (!["http:", "https:"].includes(url.protocol) || !ALLOWED_HOSTS.has(url.hostname.toLowerCase())) {
    throw new Error("淫夢Wiki 仅支持 wiki.yjsnpi.nu");
  }
  url.pathname = "/";
  url.search = "";
  url.hash = "";
  return url.href;
}

function pageUrl(title, baseUrl) {
  return new URL(`/wiki/${encodeURIComponent(String(title).replace(/\s+/g, "_"))}`, baseUrl).href;
}

export function supportsUrl(url) {
  try {
    const parsed = url instanceof URL ? url : new URL(String(url));
    if (!["http:", "https:"].includes(parsed.protocol) || !ALLOWED_HOSTS.has(parsed.hostname.toLowerCase())) return false;
    return /^\/wiki\/[^/]+$/i.test(parsed.pathname);
  } catch {
    return false;
  }
}

function titleFromUrl(url) {
  const title = decodeURIComponent(new URL(url).pathname.replace(/^\/wiki\//i, "")).replace(/_/g, " ");
  if (!title || title.includes(":")) throw new Error("仅支持淫夢Wiki作品页 URL");
  return title;
}

function parseJapaneseDate(value) {
  const text = String(value ?? "");
  const full = /(\d{4})年(\d{1,2})月(\d{1,2})日/.exec(text);
  if (full) return `${full[1]}-${String(full[2]).padStart(2, "0")}-${String(full[3]).padStart(2, "0")}`;
  const month = /(\d{4})年(\d{1,2})月/.exec(text);
  if (month) return `${month[1]}-${String(month[2]).padStart(2, "0")}`;
  return "";
}

function fieldValue(wikitext, name) {
  const re = new RegExp(`\\|\\s*${name}[ \\t]*=[ \\t]*([^\\n]*)`);
  return String(re.exec(String(wikitext ?? ""))?.[1] || "").replace(/<ref[^>]*>[\s\S]*?<\/ref>/gi, "").trim();
}

function cleanWikiText(value) {
  return String(value ?? "")
    .replace(/<ref[^>]*>[\s\S]*?<\/ref>/gi, " ")
    .replace(/\{\{[^{}]*\}\}/g, " ")
    .replace(/\[\[(?:[^\]|]+\|)?([^\]]+)\]\]/g, "$1")
    .replace(/'''?/g, "")
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

function parseActors(wikitext) {
  const section =
    /==+\s*登場人物\s*==+([\s\S]*?)(?=\n==+|$)/.exec(String(wikitext ?? ""))?.[1] || "";
  const names = [];
  for (const match of section.matchAll(/\[\[([^\]|#]+)(?:\|([^\]]+))?\]\]/g)) {
    const name = cleanWikiText(match[2] || match[1]);
    if (name && !names.includes(name) && name.length <= 40) names.push(name);
  }
  return names.slice(0, 12);
}

export function parseWorkPage(wikitext, { title = "", pageId = "", pageHref = "" } = {}) {
  const text = String(wikitext ?? "");
  if (!/\{\{\s*(?:本編|作品)/.test(text)) return null;
  const code = String(fieldValue(text, "商品番号") || "").trim().toUpperCase();
  const productName = cleanWikiText(fieldValue(text, "作品名"));
  const series = cleanWikiText(fieldValue(text, "シリーズ"));
  const releaseDate = parseJapaneseDate(fieldValue(text, "発売日"));
  const runtimeMatch = /(\d+)\s*分/.exec(fieldValue(text, "収録時間"));
  const imageName = cleanWikiText(fieldValue(text, "画像"));
  const searchTitle = String(title || series || productName || code || "").trim();
  const displayTitle = cleanWikiText(title) || [series, productName].filter(Boolean).join(" ") || code;
  const plotSection = /==+\s*概要\s*==+([\s\S]*?)(?=\n==+|$)/.exec(text)?.[1] || "";
  return {
    source: info.id,
    sourceName: info.name,
    externalId: `inmu:${pageId || title || code}`,
    sourceUrl: pageHref || pageUrl(title || code, DEFAULT_BASE_URL),
    code,
    title: displayTitle || searchTitle,
    originalTitle: displayTitle || searchTitle,
    plot: cleanWikiText(plotSection),
    releaseDate: releaseDate || null,
    runtime: runtimeMatch ? Number(runtimeMatch[1]) : null,
    studio: cleanWikiText(fieldValue(text, "レーベル")) || cleanWikiText(fieldValue(text, "メーカー")),
    label: cleanWikiText(fieldValue(text, "レーベル")),
    series,
    director: cleanWikiText(fieldValue(text, "監督")),
    rating: null,
    coverUrl: imageName
      ? new URL(`/wiki/Special:Redirect/file/${encodeURIComponent(imageName)}`, DEFAULT_BASE_URL).href
      : "",
    fanartUrl: "",
    sampleImages: [],
    actors: parseActors(text).map((name) => ({ name })),
    tags: [],
    raw: {
      pageTitle: title,
      ...(code ? { productCode: code } : {}),
      ...(imageName ? { image: imageName } : {}),
      ...(fieldValue(text, "メディア") ? { media: cleanWikiText(fieldValue(text, "メディア")) } : {}),
      ...(fieldValue(text, "販売価格") ? { priceText: cleanWikiText(fieldValue(text, "販売価格")) } : {}),
    },
  };
}

function normalizeLimit(value) {
  if (value === undefined) return 8;
  const n = Number(value);
  if (Number.isNaN(n) || n <= 0) return 0;
  return Number.isFinite(n) ? Math.floor(n) : Number.MAX_SAFE_INTEGER;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function createProvider(options = {}) {
  const opts = options && typeof options === "object" ? options : {};
  const baseUrl = normalizeBaseUrl(opts.baseUrl);
  const delayMs = opts.delayMs === undefined ? DEFAULT_DELAY_MS : Number(opts.delayMs);
  if (!Number.isFinite(delayMs) || delayMs < 0) throw new RangeError("淫夢Wiki 的 delayMs 必须是非负数字");
  const timeoutMs = opts.timeoutMs === undefined ? DEFAULT_TIMEOUT_MS : Number(opts.timeoutMs);
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) throw new RangeError("淫夢Wiki 的 timeoutMs 必须是正数");
  const fetchImpl = opts.fetchImpl === undefined ? globalThis.fetch : opts.fetchImpl;
  if (typeof fetchImpl !== "function") throw new TypeError("淫夢Wiki 需要可用的 fetchImpl");
  const userAgent = opts.userAgent === undefined || opts.userAgent === null ? DEFAULT_USER_AGENT : String(opts.userAgent);
  const cache =
    opts.cache && typeof opts.cache.get === "function" && typeof opts.cache.set === "function" ? opts.cache : new Map();
  let queue = Promise.resolve();
  let lastFinishedAt = null;
  const cacheKey = (kind, id) => `inmu_wiki:${baseUrl}:${kind}:${id}`;

  async function request(url, accept = "application/json") {
    const run = queue.then(async () => {
      if (lastFinishedAt !== null) {
        const remaining = delayMs - (performance.now() - lastFinishedAt);
        if (remaining > 0) await sleep(remaining);
      }
      try {
        const response = await fetchImpl(url, {
          method: "GET",
          headers: {
            "User-Agent": userAgent,
            Accept: accept,
            "Accept-Language": "ja,en;q=0.8",
          },
          redirect: "follow",
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (!response || typeof response.text !== "function") throw new Error("淫夢Wiki 请求失败：响应无效");
        if (response.ok === false || (typeof response.status === "number" && (response.status < 200 || response.status >= 300))) {
          const error = new Error(`淫夢Wiki 请求失败：HTTP ${response.status}${response.statusText ? ` ${response.statusText}` : ""}`);
          error.status = response.status;
          error.url = response.url || url;
          throw error;
        }
        return { text: await response.text(), finalUrl: response.url || url };
      } finally {
        lastFinishedAt = performance.now();
      }
    });
    queue = run.then(() => undefined, () => undefined);
    return run;
  }

  async function fetchWorkPage(title) {
    const url = new URL("/w/api.php", baseUrl);
    url.searchParams.set("action", "parse");
    url.searchParams.set("page", title);
    url.searchParams.set("prop", "wikitext");
    url.searchParams.set("format", "json");
    const { text, finalUrl } = await request(url.href);
    const json = JSON.parse(text);
    const wikitext = json?.parse?.wikitext?.["*"] || "";
    const work = parseWorkPage(wikitext, {
      title: json?.parse?.title || title,
      pageId: json?.parse?.pageid || "",
      pageHref: pageUrl(title, baseUrl),
    });
    if (!work) return null;
    work.sourceUrl = pageUrl(title, baseUrl);
    return work;
  }

  async function search(query, searchOptions = {}) {
    const keyword = String(query ?? "").trim();
    const max = normalizeLimit(searchOptions.limit);
    if (!keyword || max === 0) return [];
    const api = new URL("/w/rest.php/v1/search/page", baseUrl);
    api.searchParams.set("q", keyword);
    api.searchParams.set("limit", String(Math.min(20, max + 3)));
    const { text } = await request(api.href);
    let json;
    try {
      json = JSON.parse(text);
    } catch {
      throw new Error("淫夢Wiki 搜索返回的 JSON 无效");
    }
    const titles = [...new Set((json?.pages || []).map((page) => String(page?.title || "")).filter(Boolean))];
    const works = [];
    for (const title of titles.slice(0, Math.min(titles.length, max + 3))) {
      if (works.length >= max) break;
      try {
        const work = await fetchWorkPage(title);
        if (work) works.push(work);
      } catch {
        // 人物页、重定向或单个解析失败不影响其他结果。
      }
    }
    return works.slice(0, max);
  }

  async function fetchDetail(ref) {
    let title = "";
    if (ref instanceof URL) title = titleFromUrl(ref.href);
    else if (typeof ref === "string" && /^https?:\/\//i.test(ref)) title = titleFromUrl(ref);
    else title = String(typeof ref === "object" && ref ? ref.code || ref.title || "" : ref || "").trim();
    if (!title) throw new Error("无效的淫夢Wiki 作品引用");
    if (!supportsUrl(pageUrl(title, baseUrl))) throw new Error("仅支持 wiki.yjsnpi.nu 的 /wiki/ 页面");
    const key = cacheKey("detail", title);
    const cached = cache.get(key);
    if (cached) return { ...cached };
    let work = await fetchWorkPage(title);
    if (!work) {
      const found = await search(title, { limit: 1 });
      work = found[0] || null;
    }
    if (!work) throw new Error(`淫夢Wiki 未找到作品：${title}`);
    cache.set(key, work);
    return { ...work };
  }

  return { info, supportsUrl, search, fetchDetail };
}
