// KO-SHOP（www.ko-shop.com）官方商店适配器。
// 搜索：GET /products/list.php?word=<关键词>；详情：GET /products/detail.php?product_id=<id>。
// 详情公开商品代码、标题、厂牌、系列、发售日、时长、说明、主图与样例图。

export const info = Object.freeze({
  id: "ko_shop",
  name: "KO-SHOP",
  homepage: "https://www.ko-shop.com/",
  description: "KO-SHOP 官方购物站：按关键词检索 KO 系商品，读取商品代码、标题、厂牌、系列、发售日、时长、说明、封面与样例图。",
  mode: "按需查询",
  kind: "official",
  hosts: Object.freeze(["www.ko-shop.com", "ko-shop.com"]),
  imageHosts: Object.freeze(["www.ko-shop.com", "ko-shop.com"]),
  codePrefixes: Object.freeze([]),
  titleKeywords: Object.freeze(["KO-SHOP", "KO SHOP", "KOショップ"]),
});

const DEFAULT_BASE_URL = "https://www.ko-shop.com/";
const DEFAULT_DELAY_MS = 700;
const DEFAULT_TIMEOUT_MS = 30000;
const DEFAULT_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const ALLOWED_HOSTS = new Set(info.hosts);
const MAX_DETAIL_FETCH = 8;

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
  let value = String(fragment ?? "").replace(/\r\n?/g, "\n");
  value = value
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(?:p|div|li)\s*>/gi, "\n")
    .replace(/<[^>]*>/g, "");
  return decodeEntities(value)
    .replace(/\u00a0/g, " ")
    .split(/\r?\n/)
    .map((line) => line.replace(/[ \t\f\v]+/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function normalizeBaseUrl(value) {
  const url = new URL(value === undefined || value === null || value === "" ? DEFAULT_BASE_URL : String(value));
  if (!["http:", "https:"].includes(url.protocol) || !ALLOWED_HOSTS.has(url.hostname.toLowerCase())) {
    throw new Error("KO-SHOP 仅支持 ko-shop.com");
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
    return /^\/products\/detail\.php$/i.test(parsed.pathname) && Boolean(parsed.searchParams.get("product_id"));
  } catch {
    return false;
  }
}

function listUrl(keyword, baseUrl) {
  const url = new URL("/products/list.php", baseUrl);
  url.searchParams.set("word", String(keyword));
  return url.href;
}

function detailUrl(productId, baseUrl) {
  const url = new URL("/products/detail.php", baseUrl);
  url.searchParams.set("product_id", String(productId));
  return url.href;
}

export function extractSearchCards(html, baseUrl = DEFAULT_BASE_URL) {
  const cards = [];
  const seen = new Set();
  const re = /<a\b[^>]*href=["']([^"']*\/products\/detail\.php\?[^"']*\bproduct_id=(\d+)[^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let match;
  while ((match = re.exec(String(html ?? "")))) {
    const id = match[2];
    if (!id || seen.has(id)) continue;
    const inner = match[3];
    const title = textOf(/<div[^>]*class=["'][^"']*\blist_title\b[^"']*["'][^>]*>([\s\S]*?)<\/div>/i.exec(inner)?.[1] || /<img[^>]+alt=["']([\s\S]*?)["'][^>]*>/i.exec(inner)?.[1] || "");
    if (!title) continue;
    const img = /<img[^>]+src=["']([^"']+)["']/i.exec(inner)?.[1] || "";
    let coverUrl = "";
    if (img) {
      try {
        coverUrl = new URL(decodeEntities(img), baseUrl).href;
      } catch {}
    }
    seen.add(id);
    cards.push({ id, title, url: detailUrl(id, baseUrl), coverUrl });
  }
  return cards;
}

function extractFields(html) {
  const block = /<div\b[^>]*class=["'][^"']*\bdetail_product\b[^"']*["'][^>]*>([\s\S]*?)<!--\/detail_product-->/i.exec(String(html ?? ""));
  const fields = [];
  if (!block) return fields;
  const re = /<dt\b[^>]*>([\s\S]*?)<\/dt>\s*<dd\b[^>]*>([\s\S]*?)<\/dd>/gi;
  let match;
  while ((match = re.exec(block[1]))) fields.push({ name: textOf(match[1]).replace(/\s+/g, ""), html: match[2] });
  return fields;
}

function fieldHtml(fields, key) {
  return fields.find((field) => field.name.includes(key))?.html || "";
}

function stripColon(value) {
  return String(value ?? "").replace(/^[\s:：]+/, "").trim();
}

function parseDate(value) {
  const text = String(value ?? "").normalize("NFKC");
  const match = /(\d{4})年(\d{1,2})月\s*(\d{1,2})日/.exec(text);
  if (!match) return null;
  return `${match[1]}-${String(match[2]).padStart(2, "0")}-${String(match[3]).padStart(2, "0")}`;
}

function parseRuntime(value) {
  const match = /(\d+)\s*分/.exec(String(value ?? ""));
  return match ? Number(match[1]) : null;
}

export function parseDetail(html, pageUrl = "", baseUrl = DEFAULT_BASE_URL) {
  const productId = /[?&]product_id=(\d+)/i.exec(String(pageUrl))?.[1] || "";
  const block = /<div\b[^>]*class=["'][^"']*\bdetail_product\b[^"']*["'][^>]*>([\s\S]*?)<!--\/detail_product-->/i.exec(String(html ?? ""));
  const fields = extractFields(html);
  const title = textOf(/<h2\b[^>]*>([\s\S]*?)<\/h2>/i.exec(block?.[1] || "")?.[1] || "") || `KO-SHOP #${productId}`;
  const code = stripColon(textOf(fieldHtml(fields, "商品コード"))).toUpperCase();
  const maker = stripColon(textOf(fieldHtml(fields, "メーカー")));
  const series = stripColon(textOf(fieldHtml(fields, "シリーズ")));
  const tags = [];
  for (const key of ["モデルタイプ", "キーワード"]) {
    const fragment = fieldHtml(fields, key);
    for (const match of String(fragment).matchAll(/<a\b[^>]*>([\s\S]*?)<\/a>/gi)) {
      const value = textOf(match[1]);
      if (value && !tags.includes(value)) tags.push(value);
    }
    if (!fragment) continue;
    if (!/<a\b/i.test(fragment)) {
      for (const value of stripColon(textOf(fragment)).split(/\s*[\/／]\s*/).filter(Boolean)) {
        if (!tags.includes(value)) tags.push(value);
      }
    }
  }
  const descriptionMatch = /<h2[^>]*>\s*商品説明\s*<\/h2>([\s\S]*?)<\/div>/i.exec(String(html ?? ""));
  const plot = descriptionMatch ? fragmentText(descriptionMatch[1]) : "";
  const mainImage = /<div\b[^>]*class=["'][^"']*\bdetail_main_img\b[^"']*["'][^>]*>[\s\S]*?<a\b[^>]*href=["']([^"']+)["']/i.exec(String(html ?? ""))?.[1] || "";
  let coverUrl = "";
  if (mainImage) {
    try {
      coverUrl = new URL(decodeEntities(mainImage), baseUrl).href;
    } catch {}
  }
  const sampleImages = [];
  const sampleBlock = /<div\b[^>]*class=["'][^"']*\bsample_img\b[^"']*["'][^>]*>([\s\S]*?)<\/div>/i.exec(String(html ?? ""))?.[1] || "";
  for (const match of sampleBlock.matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>/gi)) {
    try {
      const url = new URL(decodeEntities(match[1]), baseUrl).href;
      if (!sampleImages.includes(url)) sampleImages.push(url);
    } catch {}
  }
  return {
    source: info.id,
    sourceName: info.name,
    externalId: code || (productId ? `ko_shop:${productId}` : pageUrl),
    sourceUrl: pageUrl,
    code,
    title,
    originalTitle: title,
    plot,
    releaseDate: parseDate(stripColon(textOf(fieldHtml(fields, "発売日")))),
    runtime: parseRuntime(textOf(fieldHtml(fields, "収録時間"))),
    studio: maker || "KO-SHOP",
    label: "",
    series,
    director: "",
    rating: null,
    coverUrl,
    fanartUrl: sampleImages[0] || "",
    sampleImages,
    actors: [],
    tags,
    raw: {
      productId: productId || null,
      productCode: code || null,
      detailUrl: pageUrl,
    },
  };
}

function normalizeLimit(value) {
  if (value === undefined) return 8;
  const number = Number(value);
  if (Number.isNaN(number) || number <= 0) return 0;
  return Number.isFinite(number) ? Math.floor(number) : Number.MAX_SAFE_INTEGER;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function createProvider(options = {}) {
  const opts = options && typeof options === "object" ? options : {};
  const baseUrl = normalizeBaseUrl(opts.baseUrl);
  const delayMs = opts.delayMs === undefined ? DEFAULT_DELAY_MS : Number(opts.delayMs);
  if (!Number.isFinite(delayMs) || delayMs < 0) throw new RangeError("KO-SHOP 的 delayMs 必须是非负数字");
  const timeoutMs = opts.timeoutMs === undefined ? DEFAULT_TIMEOUT_MS : Number(opts.timeoutMs);
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) throw new RangeError("KO-SHOP 的 timeoutMs 必须是正数");
  const fetchImpl = opts.fetchImpl === undefined ? globalThis.fetch : opts.fetchImpl;
  if (typeof fetchImpl !== "function") throw new TypeError("KO-SHOP 需要可用的 fetchImpl");
  const userAgent = opts.userAgent === undefined || opts.userAgent === null ? DEFAULT_USER_AGENT : String(opts.userAgent);
  const cache =
    opts.cache && typeof opts.cache.get === "function" && typeof opts.cache.set === "function" ? opts.cache : new Map();
  let queue = Promise.resolve();
  let lastFinishedAt = null;
  const cacheKey = (kind, id) => `ko_shop:${baseUrl}:${kind}:${id}`;

  async function request(url) {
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
            Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
            "Accept-Language": "ja,en;q=0.8",
          },
          redirect: "follow",
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (!response || typeof response.text !== "function") throw new Error("KO-SHOP 请求失败：响应无效");
        if (response.ok === false || (typeof response.status === "number" && (response.status < 200 || response.status >= 300))) {
          const error = new Error(`KO-SHOP 请求失败：HTTP ${response.status}${response.statusText ? ` ${response.statusText}` : ""}`);
          error.status = response.status;
          throw error;
        }
        return await response.text();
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
      const query = String(typeof ref === "object" && ref ? ref.externalId || ref.code || ref.productId || "" : ref || "").trim();
      if (!query) throw new Error("无效的 KO-SHOP 商品引用");
      if (/^\d+$/.test(query) || /^ko_shop:\d+$/i.test(query)) {
        const id = query.replace(/^ko_shop:/i, "");
        url = detailUrl(id, baseUrl);
      } else {
        const found = await search(query, { limit: 1 });
        if (found[0]) return found[0];
        throw new Error(`KO-SHOP 未找到商品：${query}`);
      }
    }
    if (!supportsUrl(url)) throw new Error("仅支持 ko-shop.com 的 /products/detail.php?product_id=<id> 页面");
    const productId = /[?&]product_id=(\d+)/i.exec(url)?.[1] || "";
    const key = cacheKey("detail", productId || url);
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
    if (Array.isArray(cached)) return cached.map((item) => ({ ...item }));
    const html = await request(listUrl(keyword, baseUrl));
    const cards = extractSearchCards(html, baseUrl);
    const works = [];
    for (const card of cards.slice(0, Math.min(max, MAX_DETAIL_FETCH))) {
      try {
        works.push(await fetchDetail(card.url));
      } catch (error) {
        works.push({
          source: info.id,
          sourceName: info.name,
          externalId: `ko_shop:${card.id}`,
          sourceUrl: card.url,
          code: "",
          title: card.title,
          originalTitle: card.title,
          plot: "",
          releaseDate: null,
          runtime: null,
          studio: "KO-SHOP",
          label: "",
          series: "",
          director: "",
          rating: null,
          coverUrl: card.coverUrl,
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

  return { info, supportsUrl, search, fetchDetail };
}
