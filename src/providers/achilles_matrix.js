// Achilles Matrix 官方站（achilles-matrix.com）适配器。
//
// 站点是 WordPress（作品为 product 类型文章），无需登录，也没有年龄确认 cookie：
// - 列表页 /video/、/video/page/<n>/ 每页 40 部，卡片含作品链接、系列名 + 作品名、封面与简介开头；
// - 详情页 /product/<slug>/ 含系列名 + 作品名、标签、价格、时长、发售日、画质、备注、内容简介与剧照；
// - 站内搜索（?s=）只检索博客文章、不检索作品，所以番号检索用 product-sitemap.xml 建立
//   slug → 作品页映射（找不到时才猜 /product/<番号>/），标题检索遍历 /video/ 列表页（全站 4 页）。
//
// 番号取自作品页 slug：axvn155 / axvn155-7 / axvn001。站内 slug 前缀是 AXVN，
// 但 Men's Rush / GVDB 对同一作品写作 ACM-155（实测 001–155 逐号对应），
// 所以主番号输出 ACM-155，另外把 AXVN-155 作为同一作品的别名番号一起给出。

export const info = Object.freeze({
  id: "achilles_matrix",
  name: "Achilles Matrix",
  homepage: "https://achilles-matrix.com/",
  description:
    "Achilles Matrix 官方站：按番号（AXVN-155）或标题检索作品页，解析系列、作品名、发售日、时长、价格、标签、内容简介、封面与剧照。",
  mode: "按需查询",
  kind: "official",
  hosts: Object.freeze(["achilles-matrix.com", "www.achilles-matrix.com"]),
  imageHosts: Object.freeze(["achilles-matrix.com", "www.achilles-matrix.com"]),
  codePrefixes: Object.freeze(["ACM", "AXVN"]),
  titleKeywords: Object.freeze(["ACHILLES", "AXVN"]),
});

const DEFAULT_BASE_URL = "https://achilles-matrix.com/";
const DEFAULT_DELAY_MS = 900;
const DEFAULT_TIMEOUT_MS = 30000;
const DEFAULT_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const ALLOWED_HOSTS = new Set(info.hosts.map((host) => host.toLowerCase()));
const MAX_LISTING_PAGES = 8;
const MAX_DETAIL_FETCH = 6;
const STUDIO_NAME = "Achilles Matrix";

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
  times: "×",
};

function decodeEntities(value) {
  return String(value ?? "").replace(/&(?:#(\d+)|#[xX]([0-9a-fA-F]+)|([a-zA-Z][a-zA-Z0-9]+));/g, (whole, dec, hex, name) => {
    if (dec !== undefined || hex !== undefined) {
      const codePoint = Number.parseInt(dec !== undefined ? dec : hex, dec !== undefined ? 10 : 16);
      try {
        return String.fromCodePoint(codePoint);
      } catch {
        return whole;
      }
    }
    const named = NAMED_ENTITIES[name.toLowerCase()];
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

function fragmentText(fragment) {
  const value = String(fragment ?? "")
    .replace(/\r\n?/g, "\n")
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

function resolveUrl(value, baseUrl) {
  const raw = decodeEntities(String(value ?? "").trim());
  if (!raw) return "";
  try {
    const url = new URL(raw, baseUrl);
    if (url.protocol !== "http:" && url.protocol !== "https:") return "";
    return url.href;
  } catch {
    return "";
  }
}

function pushUnique(list, value) {
  const text = String(value ?? "").trim();
  if (text && !list.includes(text)) list.push(text);
  return list;
}

function normalizeBaseUrl(value) {
  const raw = value === undefined || value === null || String(value).trim() === "" ? DEFAULT_BASE_URL : String(value);
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("Achilles Matrix 的 baseUrl 不是有效 URL");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error("Achilles Matrix 的 baseUrl 仅支持 http/https");
  if (!ALLOWED_HOSTS.has(url.hostname.toLowerCase())) throw new Error("Achilles Matrix 仅支持 achilles-matrix.com");
  url.pathname = "/";
  url.search = "";
  url.hash = "";
  return url.href;
}

function slugFromUrl(value) {
  const match = /\/product\/([^/?#]+)/i.exec(String(value ?? ""));
  return match ? decodeURIComponent(match[1]).toLowerCase() : "";
}

function parseSlugParts(value) {
  const match = /^([A-Za-z]{2,6})[\s_-]*(\d{1,5})(?:[\s_-].*)?$/.exec(String(value ?? "").trim());
  if (!match) return null;
  return {
    prefix: match[1].toUpperCase(),
    digits: match[2],
    number: Number(match[2]),
    padded: match[2].padStart(3, "0"),
  };
}

// 同一作品在 Men's Rush / GVDB 里的番号前缀（ACM）；站内 slug 与官网写法是 AXVN。
function canonicalPrefix(prefix) {
  return prefix === "AXVN" ? "ACM" : prefix;
}

/** 作品页 slug → 主番号：axvn155 / axvn155-7 / axvn001 → ACM-155 / ACM-155 / ACM-001。 */
export function codeFromSlug(slug) {
  const parts = parseSlugParts(slug);
  if (!parts) return "";
  return `${canonicalPrefix(parts.prefix)}-${parts.padded}`;
}

/** 站内 slug 写法（AXVN-155），与 ACM-155 是同一作品的别名番号。 */
export function siteCodeFromSlug(slug) {
  const parts = parseSlugParts(slug);
  if (!parts || parts.prefix !== "AXVN") return "";
  return `AXVN-${parts.padded}`;
}

/** 番号/ slug 的紧凑比较键：ACM-155、AXVN155、axvn155-7 → ACM155。 */
function compactKey(value) {
  const parts = parseSlugParts(value);
  if (!parts) return "";
  return `${canonicalPrefix(parts.prefix)}${parts.number}`;
}

export function supportsUrl(url) {
  if (typeof url !== "string" && !(url instanceof URL)) return false;
  let parsed;
  try {
    parsed = new URL(String(url).trim());
  } catch {
    return false;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
  if (!ALLOWED_HOSTS.has(parsed.hostname.toLowerCase())) return false;
  return /^\/product\/[^/]+\/?$/i.test(parsed.pathname);
}

function detailUrl(slug, baseUrl) {
  return new URL(`/product/${encodeURIComponent(String(slug))}/`, baseUrl).href;
}

function parseDateText(value) {
  const text = String(value ?? "").normalize("NFKC");
  const match = /(\d{4})[./\-年](\d{1,2})[./\-月](\d{1,2})日?/.exec(text);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function parseRuntimeMinutes(value) {
  const match = /(\d{1,3})\s*分/.exec(String(value ?? "").normalize("NFKC"));
  if (!match) return null;
  const minutes = Number(match[1]);
  return minutes > 0 ? minutes : null;
}

/** 列表卡片与详情页的标题块：<span>系列名</span><br>作品名。 */
function splitSeriesTitle(fragment) {
  const html = String(fragment ?? "");
  const span = /<span\b[^>]*>([\s\S]*?)<\/span>/i.exec(html);
  const series = textOf(span ? span[1] : "");
  const workTitle = textOf(html.replace(/<span\b[^>]*>[\s\S]*?<\/span>/i, " "));
  return { series, workTitle };
}

/** 「バーチャル顔射 ver.65」「俺のケツと穴、よく見て！_ver.4」→ 去掉卷号后缀的系列名。 */
function seriesBaseName(value) {
  return String(value ?? "")
    .replace(/[\s_\-]*ver\.?\s*\d+$/i, "")
    .trim();
}

function joinTitle(series, workTitle) {
  return [series, workTitle].filter(Boolean).join(" ").replace(/\s+/g, " ").trim();
}

/** 列表页卡片：<div class="col-md-3 ..."> 里含作品链接、封面、标题块与简介开头。 */
export function parseListingCards(html, baseUrl = DEFAULT_BASE_URL) {
  const source = String(html ?? "");
  const chunks = source.split(/<div\b[^>]*class=["'][^"']*\bcol-md-3\b[^"']*["'][^>]*>/i).slice(1);
  const cards = [];
  const seen = new Set();
  for (const chunk of chunks) {
    const href = /<a\b[^>]*href=["']([^"']*\/product\/[^"']+)["']/i.exec(chunk);
    if (!href) continue;
    const url = resolveUrl(href[1], baseUrl);
    if (!url || seen.has(url)) continue;
    const slug = slugFromUrl(url);
    const { series, workTitle } = splitSeriesTitle(/<h3\b[^>]*class=["'][^"']*panel-title-name[^"']*["'][^>]*>([\s\S]*?)<\/h3>/i.exec(chunk)?.[1] || "");
    const description = textOf(/<div\b[^>]*class=["'][^"']*panel-title-pro2[^"']*["'][^>]*>([\s\S]*?)<\/div>/i.exec(chunk)?.[1] || "");
    const image = /<img\b[^>]*\bsrc=["']([^"']+)["']/i.exec(chunk)?.[1] || "";
    const title = joinTitle(series, workTitle);
    if (!title && !slug) continue;
    seen.add(url);
    cards.push({
      url,
      slug,
      code: codeFromSlug(slug),
      series,
      workTitle,
      title,
      description,
      coverUrl: resolveUrl(image, baseUrl),
    });
  }
  return cards;
}

function extractStaffRows(html) {
  const block = /<table\b[^>]*\bid=["']staff["'][^>]*>([\s\S]*?)<\/table>/i.exec(String(html ?? ""))?.[1] || "";
  const rows = {};
  for (const match of block.matchAll(/<tr\b[^>]*>\s*<th\b[^>]*>([\s\S]*?)<\/th>\s*<td\b[^>]*>([\s\S]*?)<\/td>\s*<\/tr>/gi)) {
    const name = textOf(match[1]).replace(/\s+/g, "");
    if (name) rows[name] = match[2];
  }
  return rows;
}

function extractGallery(html, baseUrl) {
  const source = String(html ?? "");
  const block = /<div\b[^>]*class=["'][^"']*\bslider-for\b[^"']*["'][^>]*>([\s\S]*?)<\/div>/i.exec(source)?.[1] || "";
  const images = [];
  for (const img of block.matchAll(/<img\b[^>]*\bsrc=["']([^"']+)["']/gi)) {
    const resolved = resolveUrl(img[1], baseUrl);
    if (resolved) pushUnique(images, resolved);
  }
  return images;
}

export function parseDetail(html, pageUrl = "", baseUrl = DEFAULT_BASE_URL) {
  const source = String(html ?? "");
  const slug = slugFromUrl(pageUrl);
  const code = codeFromSlug(slug);
  const siteCode = siteCodeFromSlug(slug);
  const codes = [];
  pushUnique(codes, code);
  pushUnique(codes, siteCode);
  const heading =
    /<div\b[^>]*class=["']h3["'][^>]*>([\s\S]*?)<\/div>/i.exec(source)?.[1] ||
    /<h3\b[^>]*class=["'][^"']*panel-title-name[^"']*["'][^>]*>([\s\S]*?)<\/h3>/i.exec(source)?.[1] ||
    "";
  const { series: rawSeries, workTitle } = splitSeriesTitle(heading);
  const title = joinTitle(rawSeries, workTitle);
  if (!title && !code) {
    throw new Error(`Achilles Matrix 详情页无法识别作品：${pageUrl || slug || "(未知)"}`);
  }

  const rows = extractStaffRows(source);
  const tags = [];
  for (const anchor of String(rows["タグ"] || "").matchAll(/<a\b[^>]*>([\s\S]*?)<\/a>/gi)) {
    pushUnique(tags, textOf(anchor[1]));
  }
  const gallery = extractGallery(source, baseUrl);
  const series = seriesBaseName(rawSeries);

  return {
    source: info.id,
    sourceName: info.name,
    externalId: code || slug || title,
    sourceUrl: pageUrl || (slug ? detailUrl(slug, baseUrl) : ""),
    code,
    codes,
    title: title || code,
    originalTitle: title || code,
    plot: fragmentText(rows["内容"] || ""),
    releaseDate: parseDateText(rows["発売日時"] || ""),
    runtime: parseRuntimeMinutes(rows["分数"] || ""),
    studio: STUDIO_NAME,
    label: "",
    series,
    director: "",
    rating: null,
    coverUrl: gallery[0] || "",
    fanartUrl: gallery[1] || "",
    sampleImages: gallery.slice(1),
    actors: [],
    tags,
    raw: {
      slug: slug || null,
      productCode: code || null,
      codes,
      siteCode: siteCode || null,
      seriesLabel: rawSeries || null,
      workTitle: workTitle || null,
      price: textOf(rows["価格"] || "") || null,
      quality: textOf(rows["画質"] || "") || null,
      note: textOf(rows["備考"] || "") || null,
      detailUrl: pageUrl || "",
    },
  };
}

function normalizeLimit(value) {
  if (value === undefined) return 8;
  const number = Number(value);
  if (Number.isNaN(number) || number <= 0) return 0;
  return Number.isFinite(number) ? Math.floor(number) : Number.MAX_SAFE_INTEGER;
}

function normalizeText(value) {
  return String(value ?? "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

function compactText(value) {
  return normalizeText(value).replace(/[^a-z0-9\u3040-\u30ff\u4e00-\u9fff]+/g, "");
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function createProvider(options = {}) {
  const opts = options && typeof options === "object" ? options : {};
  const baseUrl = normalizeBaseUrl(opts.baseUrl);
  const delayMs = opts.delayMs === undefined ? DEFAULT_DELAY_MS : Number(opts.delayMs);
  if (!Number.isFinite(delayMs) || delayMs < 0) throw new RangeError("Achilles Matrix 的 delayMs 必须是非负数字");
  const timeoutMs = opts.timeoutMs === undefined ? DEFAULT_TIMEOUT_MS : Number(opts.timeoutMs);
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) throw new RangeError("Achilles Matrix 的 timeoutMs 必须是正数");
  const fetchImpl = opts.fetchImpl === undefined ? globalThis.fetch : opts.fetchImpl;
  if (typeof fetchImpl !== "function") throw new TypeError("Achilles Matrix 需要可用的 fetchImpl");
  const userAgent = opts.userAgent === undefined || opts.userAgent === null ? DEFAULT_USER_AGENT : String(opts.userAgent);
  const cache = opts.cache && typeof opts.cache.get === "function" && typeof opts.cache.set === "function" ? opts.cache : new Map();
  const cacheKey = (kind, id) => `achilles_matrix:${baseUrl}:${kind}:${id}`;

  let queue = Promise.resolve();
  let lastFinishedAt = null;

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
        if (!response || typeof response.text !== "function") throw new Error("Achilles Matrix 请求失败：响应无效");
        const status = typeof response.status === "number" ? response.status : 200;
        if (response.ok === false || status < 200 || status >= 300) {
          const error = new Error(`Achilles Matrix 请求失败：HTTP ${status}${response.statusText ? ` ${response.statusText}` : ""}`);
          error.status = status;
          error.url = url;
          throw error;
        }
        return await response.text();
      } finally {
        lastFinishedAt = performance.now();
      }
    });
    queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  /** product-sitemap.xml 里的作品页 → 紧凑番号: URL 映射（整站约 155 部，一次拉取后缓存）。 */
  async function loadProductIndex() {
    const key = cacheKey("index", baseUrl);
    const cached = cache.get(key);
    if (cached) return cached;
    const html = await request(new URL("/product-sitemap.xml", baseUrl).href);
    const index = new Map();
    for (const match of html.matchAll(/<loc>\s*(?:<!\[CDATA\[)?\s*([^<\]]+?)\s*(?:\]\]>)?\s*<\/loc>/gi)) {
      const url = resolveUrl(match[1], baseUrl);
      if (!url || !/\/product\//i.test(new URL(url).pathname)) continue;
      const compact = compactKey(slugFromUrl(url));
      if (compact && !index.has(compact)) index.set(compact, url);
    }
    cache.set(key, index);
    return index;
  }

  /** /video/ 列表页（分页 /video/page/<n>/），整站只有几页，逐页拉到空页为止。 */
  async function loadListingCards() {
    const key = cacheKey("listing", baseUrl);
    const cached = cache.get(key);
    if (cached) return cached;
    const cards = [];
    const seen = new Set();
    for (let page = 1; page <= MAX_LISTING_PAGES; page += 1) {
      const url = page === 1 ? new URL("/video/", baseUrl).href : new URL(`/video/page/${page}/`, baseUrl).href;
      let html;
      try {
        html = await request(url);
      } catch (error) {
        if (page > 1) break;
        throw error;
      }
      const pageCards = parseListingCards(html, baseUrl);
      if (!pageCards.length) break;
      let added = 0;
      for (const card of pageCards) {
        if (seen.has(card.url)) continue;
        seen.add(card.url);
        cards.push(card);
        added += 1;
      }
      if (!added) break;
    }
    cache.set(key, cards);
    return cards;
  }

  function cloneWork(work) {
    return {
      ...work,
      codes: [...(work.codes || [])],
      sampleImages: [...(work.sampleImages || [])],
      actors: (work.actors || []).map((actor) => ({ ...actor })),
      tags: [...(work.tags || [])],
    };
  }

  async function readDetail(url) {
    const key = cacheKey("detail", url);
    const cached = cache.get(key);
    if (cached) return cloneWork(cached);
    const html = await request(url);
    const work = parseDetail(html, url, baseUrl);
    cache.set(key, work);
    return cloneWork(work);
  }

  function fallbackWorkFromCard(card) {
    return {
      source: info.id,
      sourceName: info.name,
      externalId: card.code || card.slug || card.url,
      sourceUrl: card.url,
      code: card.code,
      codes: card.code ? [card.code] : [],
      title: card.title || card.code || `Achilles Matrix ${card.slug}`,
      originalTitle: card.title || card.code || "",
      plot: card.description || "",
      releaseDate: null,
      runtime: null,
      studio: STUDIO_NAME,
      label: "",
      series: seriesBaseName(card.series),
      director: "",
      rating: null,
      coverUrl: card.coverUrl || "",
      fanartUrl: "",
      sampleImages: [],
      actors: [],
      tags: [],
      raw: {
        slug: card.slug || null,
        productCode: card.code || null,
        codes: card.code ? [card.code] : [],
        seriesLabel: card.series || null,
        workTitle: card.workTitle || null,
        detailUrl: card.url,
        detailError: true,
      },
    };
  }

  function directDetailUrl(ref) {
    if (ref instanceof URL) return supportsUrl(ref.href) ? ref.href : "";
    if (typeof ref === "object" && ref) {
      for (const value of [ref.sourceUrl, ref.url]) {
        if (!value) continue;
        const abs = resolveUrl(value, baseUrl);
        if (abs && supportsUrl(abs)) return abs;
      }
      return "";
    }
    const value = String(ref ?? "").trim();
    if (!value) return "";
    if (/^https?:\/\//i.test(value) || value.startsWith("/")) {
      const abs = resolveUrl(value, baseUrl);
      return abs && supportsUrl(abs) ? abs : "";
    }
    return "";
  }

  async function searchByCode(code, max) {
    const compact = compactKey(code);
    if (!compact) return [];
    let url = "";
    try {
      const index = await loadProductIndex();
      url = index.get(compact) || "";
    } catch {
      url = "";
    }
    if (!url) {
      try {
        const cards = await loadListingCards();
        const hit = cards.find((card) => compactKey(card.slug) === compact);
        if (hit) url = hit.url;
      } catch {
        // 列表页失败时继续尝试直接猜地址
      }
    }
    if (!url) {
      // 兜底猜地址：站内 slug 是 axvn + 三位补零（axvn022）；带 -7 后缀的 slug 只能靠索引/列表命中。
      const parts = parseSlugParts(code);
      const slugGuess = parts ? `axvn${parts.padded}` : compact.toLowerCase();
      url = new URL(`/product/${slugGuess}/`, baseUrl).href;
    }
    let work;
    try {
      work = await readDetail(url);
    } catch {
      return [];
    }
    // 猜出来的地址如果存在但番号不符（例如 WordPress 把别的 slug 归一化），不返回误匹配结果。
    if (work.code && compactKey(work.code) !== compact) return [];
    return [work].slice(0, max);
  }

  function rankCards(cards, keyword) {
    const needle = normalizeText(keyword);
    const compactNeedle = compactText(keyword);
    const tokens = needle.split(" ").filter((token) => token.length >= 2);
    const scored = cards.map((card, index) => {
      const title = normalizeText(`${card.title || ""} ${card.series || ""} ${card.workTitle || ""}`);
      const compactTitle = compactText(title);
      const description = normalizeText(card.description || "");
      let score = 0;
      if (compactNeedle && compactText(card.code) === compactNeedle) score += 1000;
      if (needle && title.includes(needle)) score += 200;
      else if (compactNeedle && compactTitle.includes(compactNeedle)) score += 120;
      if (tokens.length > 1 && tokens.every((token) => title.includes(token))) score += 80;
      else if (tokens.length && tokens.every((token) => description.includes(token) || title.includes(token))) score += 30;
      if (description.includes(needle)) score += 20;
      return { card, index, score };
    });
    return scored
      .filter((item) => item.score > 0)
      .sort((a, b) => b.score - a.score || a.index - b.index)
      .map((item) => item.card);
  }

  async function searchByKeyword(keyword, max) {
    const cards = await loadListingCards();
    const ranked = rankCards(cards, keyword).slice(0, Math.min(max, MAX_DETAIL_FETCH));
    const works = [];
    for (const card of ranked) {
      let work;
      try {
        work = await readDetail(card.url);
      } catch {
        work = fallbackWorkFromCard(card);
      }
      if (card.coverUrl) work.coverUrl = card.coverUrl;
      works.push(work);
    }
    return works.slice(0, max);
  }

  async function search(query, searchOptions = {}) {
    const keyword = query === undefined || query === null ? "" : String(query).trim();
    const max = normalizeLimit(searchOptions && searchOptions.limit !== undefined ? searchOptions.limit : 8);
    if (!keyword || max === 0) return [];
    if (compactKey(keyword)) return searchByCode(keyword, max);
    return searchByKeyword(keyword, max);
  }

  async function fetchDetail(ref) {
    const url = directDetailUrl(ref);
    if (url) return readDetail(url);
    const rawQuery =
      typeof ref === "object" && ref ? String(ref.externalId ?? ref.code ?? ref.id ?? "") : String(ref ?? "");
    const query = rawQuery.replace(/^achilles_matrix:/i, "").trim();
    if (!query) throw new Error("Achilles Matrix 需要作品番号或作品页 URL");
    const found = await search(query, { limit: 1 });
    if (found[0]) return found[0];
    throw new Error(`Achilles Matrix 未找到作品：${query}`);
  }

  return { info, supportsUrl, search, fetchDetail };
}
