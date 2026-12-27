// ONA COLLE（ona-colle.net）官方配信站适配器。
// 入口为年龄确认页，先 GET /age/verify 获取公开年龄 cookie；
// 搜索 GET /search?keyword=...；详情 GET /video/<数字ID>。
// 站点公开标题、分类、模特、公开日、时长、简介、封面与官方商品链接；搜索不按番号匹配。

export const info = Object.freeze({
  id: "onacolle",
  name: "ONA COLLE",
  homepage: "https://ona-colle.net/",
  description:
    "ONA COLLE（ona-colle.net）官方配信站：携带公开年龄确认 cookie 按标题搜索，读取标题、分类、模特、公开日、时长、简介、封面与官方商品链接；支持 /video/<id> 详情页 URL 导入。",
  mode: "按需查询",
  kind: "official",
  hosts: Object.freeze(["ona-colle.net", "www.ona-colle.net"]),
  imageHosts: Object.freeze(["ona-colle.net", "www.ona-colle.net"]),
  // 站点搜索不按番号索引，codePrefixes 必须为空，避免被按番号路由白白请求。
  codePrefixes: Object.freeze([]),
  titleKeywords: Object.freeze(["ONA COLLE", "ONACOLLE", "ONA-COLLE", "オナコレ", "MEDIA ADDICTION", "メディアアディクション"]),
});

const DEFAULT_BASE_URL = "https://ona-colle.net/";
const DEFAULT_DELAY_MS = 700;
const DEFAULT_TIMEOUT_MS = 30000;
const DEFAULT_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const ALLOWED_HOSTS = new Set(info.hosts);
const MAX_DETAIL_FETCH = 6;
const AGE_COOKIE_TTL_MS = 60 * 60 * 1000;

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
  lsquo: "‘",
  rsquo: "’",
  ldquo: "“",
  rdquo: "”",
};

function decodeEntities(value) {
  return String(value ?? "").replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]+);/gi, (whole, ref) => {
    if (ref[0] === "#") {
      const hex = ref[1] === "x" || ref[1] === "X";
      const codePoint = Number.parseInt(ref.slice(hex ? 2 : 1), hex ? 16 : 10);
      try {
        return String.fromCodePoint(codePoint);
      } catch {
        return whole;
      }
    }
    const named = NAMED_ENTITIES[ref.toLowerCase()];
    return named === undefined ? whole : named;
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

function normalizeBaseUrl(value) {
  const url = new URL(value === undefined || value === null || value === "" ? DEFAULT_BASE_URL : String(value));
  if (!["http:", "https:"].includes(url.protocol) || !ALLOWED_HOSTS.has(url.hostname.toLowerCase())) {
    throw new Error("ONA COLLE 仅支持 ona-colle.net");
  }
  url.pathname = "/";
  url.search = "";
  url.hash = "";
  return url.href;
}

export function supportsUrl(url) {
  try {
    const parsed = url instanceof URL ? url : new URL(String(url));
    if (!["http:", "https:"].includes(parsed.protocol) || !ALLOWED_HOSTS.has(parsed.hostname.toLowerCase())) return false;
    return /^\/video\/\d+\/?$/i.test(parsed.pathname);
  } catch {
    return false;
  }
}

function searchUrl(keyword, baseUrl) {
  const url = new URL("/search", baseUrl);
  url.searchParams.set("keyword", String(keyword));
  return url.href;
}

function detailUrl(id, baseUrl) {
  return new URL(`/video/${encodeURIComponent(String(id))}`, baseUrl).href;
}

function parseDate(value) {
  const text = String(value ?? "");
  const slash = /(\d{4})\/(\d{1,2})\/(\d{1,2})/.exec(text);
  if (slash) return `${slash[1]}-${String(slash[2]).padStart(2, "0")}-${String(slash[3]).padStart(2, "0")}`;
  const jp = /(\d{4})年(\d{1,2})月(\d{1,2})日/.exec(text);
  if (jp) return `${jp[1]}-${String(jp[2]).padStart(2, "0")}-${String(jp[3]).padStart(2, "0")}`;
  return "";
}

function parseReleaseDate(value) {
  const text = String(value ?? "");
  const jpPublished = /(\d{4})年(\d{1,2})月(\d{1,2})日公開/.exec(text);
  if (jpPublished) {
    return `${jpPublished[1]}-${String(jpPublished[2]).padStart(2, "0")}-${String(jpPublished[3]).padStart(2, "0")}`;
  }
  return parseDate(text);
}

function normalizeCode(value) {
  return String(value ?? "").trim().toUpperCase();
}

export function extractSearchCards(html, baseUrl = DEFAULT_BASE_URL) {
  const cards = [];
  const seen = new Set();
  const re = /<a\b([^>]*\bclass=["'][^"']*\bcontent-card\b[^"']*["'][^>]*)>([\s\S]*?)<\/a>/gi;
  let match;
  while ((match = re.exec(String(html ?? "")))) {
    const id = /\/video\/(\d+)/i.exec(match[1])?.[1] || "";
    if (!id || seen.has(id)) continue;
    const inner = match[2];
    const titleRaw =
      /<h3[^>]*>([\s\S]*?)<\/h3>/i.exec(inner)?.[1] ||
      /<img[^>]+alt=["']([\s\S]*?)["'][^>]*>/i.exec(inner)?.[1] ||
      "";
    const title = textOf(titleRaw);
    if (!title) continue;
    const img = /<img[^>]+src=["']([^"']+)["']/i.exec(inner)?.[1] || "";
    let coverUrl = "";
    if (img) {
      try {
        coverUrl = new URL(decodeEntities(img), baseUrl).href;
      } catch {}
    }
    seen.add(id);
    cards.push({
      id,
      title,
      url: detailUrl(id, baseUrl),
      coverUrl,
      releaseDate: parseDate(textOf(inner)) || null,
    });
  }
  return cards;
}

export function parseDetail(html, pageUrl = "", baseUrl = DEFAULT_BASE_URL) {
  const pageId = /\/video\/(\d+)\/?/i.exec(String(pageUrl))?.[1] || "";
  const title = textOf(/<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(String(html ?? ""))?.[1] || "") || `ONA COLLE #${pageId}`;
  const officialMatch = /https?:\/\/www\.mediaaddiction-escort\.com\/([a-z]{2,}-\d+)/i.exec(String(html ?? ""));
  const code = normalizeCode(officialMatch?.[1] || "");
  const tags = [];
  for (const match of String(html ?? "").matchAll(
    /<a\b[^>]*href=["'][^"']*check_section[^"']*["'][^>]*>([\s\S]*?)<\/a>/gi,
  )) {
    const tag = textOf(match[1]);
    if (tag && !tags.includes(tag)) tags.push(tag);
  }
  const descriptionMatch = /<h3[^>]*>\s*商品説明\s*<\/h3>\s*<div[^>]*>([\s\S]*?)<\/div>/i.exec(String(html ?? ""));
  const descriptionHtml = descriptionMatch?.[1] || "";
  const plot = textOf(descriptionHtml);
  const modelMatch = /【モデル】\s*([^<\n]+)/i.exec(descriptionHtml);
  const actors = modelMatch ? [{ name: textOf(modelMatch[1]) }].filter((actor) => actor.name) : [];
  const releaseDate = parseReleaseDate(String(html ?? ""));
  const runtimeMatch = /(\d+)\s*分/.exec(textOf(String(html ?? "")));
  const coverMatch = /<img[^>]+src=["'](\/api\/photo\/[^"']+)["']/i.exec(String(html ?? ""));
  let coverUrl = "";
  if (coverMatch) {
    try {
      coverUrl = new URL(decodeEntities(coverMatch[1]), baseUrl).href;
    } catch {}
  }
  return {
    source: info.id,
    sourceName: info.name,
    externalId: code || (pageId ? `onacolle:${pageId}` : pageUrl),
    sourceUrl: pageUrl,
    code,
    title,
    originalTitle: title,
    plot,
    releaseDate: releaseDate || null,
    runtime: runtimeMatch ? Number(runtimeMatch[1]) : null,
    studio: "ONA COLLE",
    label: "ONA COLLE",
    series: "",
    director: "",
    rating: null,
    coverUrl,
    fanartUrl: "",
    sampleImages: [],
    actors,
    tags,
    raw: {
      detailId: pageId || null,
      detailUrl: pageUrl,
      ...(code ? { productCode: code } : {}),
      ...(officialMatch ? { officialUrl: officialMatch[0] } : {}),
    },
  };
}

function normalizeLimit(value) {
  if (value === undefined) return 8;
  const number = Number(value);
  if (Number.isNaN(number) || number <= 0) return 0;
  return Number.isFinite(number) ? Math.floor(number) : Number.MAX_SAFE_INTEGER;
}

function searchKeywordVariants(keyword) {
  const raw = String(keyword ?? "").trim();
  const variants = [raw];
  const punctuationFree = raw
    .replace(/[!！?？。、,，:：;；"“”'‘’()（）\[\]【】『』]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (punctuationFree && !variants.includes(punctuationFree)) variants.push(punctuationFree);
  const firstToken = punctuationFree.split(/\s+/)[0];
  if (firstToken && firstToken.length >= 2 && !variants.includes(firstToken)) variants.push(firstToken);
  return variants;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function cookiePairs(response) {
  const headers = response?.headers;
  if (!headers) return [];
  const raw =
    typeof headers.getSetCookie === "function"
      ? headers.getSetCookie()
      : [headers.get?.("set-cookie")].filter(Boolean);
  return (raw || [])
    .flatMap((value) => String(value).split(/,(?=\s*[A-Za-z0-9_-]+=)/))
    .map((value) => value.split(";")[0].trim())
    .filter(Boolean);
}

export function createProvider(options = {}) {
  const opts = options && typeof options === "object" ? options : {};
  const baseUrl = normalizeBaseUrl(opts.baseUrl);
  const delayMs = opts.delayMs === undefined ? DEFAULT_DELAY_MS : Number(opts.delayMs);
  if (!Number.isFinite(delayMs) || delayMs < 0) throw new RangeError("ONA COLLE 的 delayMs 必须是非负数字");
  const timeoutMs = opts.timeoutMs === undefined ? DEFAULT_TIMEOUT_MS : Number(opts.timeoutMs);
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) throw new RangeError("ONA COLLE 的 timeoutMs 必须是正数");
  const fetchImpl = opts.fetchImpl === undefined ? globalThis.fetch : opts.fetchImpl;
  if (typeof fetchImpl !== "function") throw new TypeError("ONA COLLE 需要可用的 fetchImpl");
  const userAgent = opts.userAgent === undefined || opts.userAgent === null ? DEFAULT_USER_AGENT : String(opts.userAgent);
  const cache =
    opts.cache && typeof opts.cache.get === "function" && typeof opts.cache.set === "function" ? opts.cache : new Map();
  let queue = Promise.resolve();
  let lastFinishedAt = null;
  let ageCookie = "";
  let ageCookieExpiresAt = 0;
  const cacheKey = (kind, id) => `onacolle:${baseUrl}:${kind}:${id}`;

  async function ensureAgeCookie() {
    if (ageCookie && Date.now() < ageCookieExpiresAt) return;
    const response = await fetchImpl(new URL("/age/verify?redirect=%2F", baseUrl).href, {
      method: "GET",
      headers: {
        "User-Agent": userAgent,
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "ja,en;q=0.8",
      },
      redirect: "manual",
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response || (typeof response.status === "number" && (response.status < 200 || response.status >= 400))) {
      throw new Error(`ONA COLLE 年龄确认失败：HTTP ${response?.status ?? "unknown"}`);
    }
    const pairs = cookiePairs(response);
    if (!pairs.length) throw new Error("ONA COLLE 年龄确认未返回 cookie");
    ageCookie = pairs.join("; ");
    ageCookieExpiresAt = Date.now() + AGE_COOKIE_TTL_MS;
  }

  async function request(url) {
    const run = queue.then(async () => {
      if (lastFinishedAt !== null) {
        const remaining = delayMs - (performance.now() - lastFinishedAt);
        if (remaining > 0) await sleep(remaining);
      }
      try {
        await ensureAgeCookie();
        const response = await fetchImpl(url, {
          method: "GET",
          headers: {
            "User-Agent": userAgent,
            Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
            "Accept-Language": "ja,en;q=0.8",
            Cookie: ageCookie,
          },
          redirect: "follow",
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (!response || typeof response.text !== "function") throw new Error("ONA COLLE 请求失败：响应无效");
        if (response.ok === false || (typeof response.status === "number" && (response.status < 200 || response.status >= 300))) {
          const error = new Error(`ONA COLLE 请求失败：HTTP ${response.status}${response.statusText ? ` ${response.statusText}` : ""}`);
          error.status = response.status;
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

  async function fetchDetail(ref) {
    let url = "";
    if (ref instanceof URL) url = ref.href;
    else if (typeof ref === "string" && /^https?:\/\//i.test(ref)) url = ref;
    else {
      const query = String(typeof ref === "object" && ref ? ref.code || ref.externalId || "" : ref || "").trim();
      if (!query) throw new Error("无效的 ONA COLLE 作品引用");
      const found = await search(query, { limit: 1 });
      if (found[0]) return found[0];
      throw new Error(`ONA COLLE 未找到作品：${query}`);
    }
    if (!supportsUrl(url)) throw new Error("仅支持 ona-colle.net 的 /video/<id> 作品页");
    const id = /\/video\/(\d+)\/?/i.exec(url)?.[1] || url;
    const key = cacheKey("detail", id);
    const cached = cache.get(key);
    if (cached) return { ...cached };
    const { text, finalUrl } = await request(url);
    const work = parseDetail(text, finalUrl || url, baseUrl);
    cache.set(key, work);
    return { ...work };
  }

  async function search(query, searchOptions = {}) {
    const keyword = String(query ?? "").trim();
    const max = normalizeLimit(searchOptions.limit);
    if (!keyword || max === 0) return [];
    const key = cacheKey("search", keyword);
    const cached = cache.get(key);
    if (Array.isArray(cached)) return cached.map((item) => ({ ...item }));
    let cards = [];
    let lastError = null;
    for (const variant of searchKeywordVariants(keyword)) {
      try {
        const { text } = await request(searchUrl(variant, baseUrl));
        cards = extractSearchCards(text, baseUrl);
        if (cards.length) break;
      } catch (error) {
        lastError = error;
      }
    }
    if (!cards.length && lastError) throw lastError;
    const works = [];
    for (const card of cards.slice(0, Math.min(max, MAX_DETAIL_FETCH))) {
      try {
        works.push(await fetchDetail(card.url));
      } catch {
        works.push({
          source: info.id,
          sourceName: info.name,
          externalId: `onacolle:${card.id}`,
          sourceUrl: card.url,
          code: "",
          title: card.title,
          originalTitle: card.title,
          plot: "",
          releaseDate: card.releaseDate || null,
          runtime: null,
          studio: "ONA COLLE",
          label: "ONA COLLE",
          series: "",
          director: "",
          rating: null,
          coverUrl: card.coverUrl,
          fanartUrl: "",
          sampleImages: [],
          actors: [],
          tags: [],
          raw: { detailId: card.id, detailUrl: card.url, detailFailed: true },
        });
      }
    }
    cache.set(key, works);
    return works.slice(0, max);
  }

  return { info, supportsUrl, search, fetchDetail };
}
