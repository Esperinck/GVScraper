// TRANCE VIDEO 官方配信站 TRANCE MARKET（www.trance-video.com）适配器。
// 搜索：GET /product/search?keyword=<关键词> → 302 设置 TRANCE 会话 cookie → /product/result 结果页；
// 详情：GET /product/detail/<商品ID>（旧链接 /sr/detail.php?id=<id> 会重定向到新路径）。
// 页面为 UTF-8 服务端渲染，公开信息不需要登录，也没有年龄确认 cookie；但搜索结果依赖搜索时
// 下发的会话 cookie，因此这里自带一个最小 cookie jar，并在请求之间串行限速。

export const info = Object.freeze({
  id: "trance_video",
  name: "TRANCE VIDEO",
  homepage: "https://www.trance-video.com/",
  description:
    "TRANCE VIDEO / TRANCE MARKET 官方配信站：按作品编号或标题检索公开作品页，解析作品编号（TR-11-0032-01、TP-01-0011-00）、社内品番别名（tr_mg_032 → TR-MG032）、标题、发行日、时长、厂牌、系列、分类、出演模特、封面与剧照。",
  mode: "按需查询",
  kind: "official",
  hosts: Object.freeze(["www.trance-video.com", "trance-video.com"]),
  imageHosts: Object.freeze(["www.trance-video.com", "trance-video.com"]),
  // 作品编号前缀：TR（TRANCE）、TM（TRANCE MIX）、TO（TRANCE ORIGINAL）、TX（TRANCE AIX）、TP（パッケージ）。
  codePrefixes: Object.freeze(["TR", "TM", "TO", "TX", "TP"]),
  titleKeywords: Object.freeze(["TRANCE", "トランスビデオ", "TRANCE VIDEO", "TRANCE MARKET"]),
});

const DEFAULT_BASE_URL = "https://www.trance-video.com/";
const DEFAULT_DELAY_MS = 900;
const DEFAULT_TIMEOUT_MS = 30000;
const DEFAULT_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const ALLOWED_HOSTS = new Set(info.hosts);
const MAX_DETAIL_FETCH = 6;
const MAX_REDIRECTS = 5;
const PRODUCT_CODE_RE = /^[A-Z]{2}-\d{2}-\d{4}-\d{2}$/;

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
    throw new Error("TRANCE VIDEO 的 baseUrl 不是有效 URL");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("TRANCE VIDEO 的 baseUrl 仅支持 http/https");
  }
  if (!ALLOWED_HOSTS.has(url.hostname.toLowerCase())) throw new Error("TRANCE VIDEO 仅支持 trance-video.com");
  url.pathname = "/";
  url.search = "";
  url.hash = "";
  return url.href;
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
  if (/^\/product\/detail\/\d+\/?$/i.test(parsed.pathname)) return true;
  // 旧版链接：/sr/detail.php?id=<商品ID>，会 301 到新路径。
  return /^\/sr\/detail\.php$/i.test(parsed.pathname) && /^\d+$/.test(String(parsed.searchParams.get("id") || ""));
}

function searchUrl(keyword, baseUrl) {
  const url = new URL("/product/search", baseUrl);
  url.searchParams.set("keyword", String(keyword));
  return url.href;
}

function detailUrl(productId, baseUrl) {
  return new URL(`/product/detail/${encodeURIComponent(String(productId))}`, baseUrl).href;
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

function parseRuntime(value) {
  const match = /(\d{1,3}):(\d{2}):(\d{2})/.exec(String(value ?? ""));
  if (!match) return null;
  const seconds = Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]);
  return seconds > 0 ? Math.round(seconds / 60) : null;
}

function codeFromImagePath(value) {
  const match = /([A-Z]{2}-\d{2}-\d{4}-\d{2})-\d{2}_\d+\.(?:jpe?g|webp|png)/i.exec(String(value ?? ""));
  return match ? match[1].toUpperCase() : "";
}

/** 社内品番：详情页右下角的 tr_mg_032 → TR-MG032（对应 HUNK / GVDB 使用的 TR-MG032）。 */
function aliasCodeFromMarker(marker) {
  const match = /^([a-z]{2,3})_([a-z]{2})_(\d{1,4})$/i.exec(String(marker ?? "").trim());
  if (!match) return "";
  return `${match[1].toUpperCase()}-${match[2].toUpperCase()}${match[3].padStart(3, "0")}`;
}

function extractMarker(html) {
  const source = String(html ?? "");
  const styled = /<div[^>]*style=["'][^"']*text-align:\s*right[^"']*["'][^>]*>\s*([a-z0-9_]+)\s*<\/div>/i.exec(source);
  if (styled) return styled[1].trim();
  const direct = /\b((?:tr|tx|tm|to|tp)_[a-z]{2}_\d{1,4})\b/i.exec(source);
  return direct ? direct[1].trim() : "";
}

export function extractSearchCards(html, baseUrl = DEFAULT_BASE_URL) {
  const cards = [];
  const seen = new Set();
  const source = String(html ?? "");
  const listPattern = /<ul\b[^>]*class=["'][^"']*\btitle_list\b[^"']*["'][^>]*>([\s\S]*?)<\/ul>/gi;
  let listMatch;
  while ((listMatch = listPattern.exec(source)) !== null) {
    const itemPattern = /<li\b[^>]*>([\s\S]*?)<\/li>/gi;
    let itemMatch;
    while ((itemMatch = itemPattern.exec(listMatch[1])) !== null) {
      const item = itemMatch[1];
      const link = /href=["'][^"']*\/product\/detail\/(\d+)[^"']*["']/i.exec(item);
      if (!link) continue;
      const id = link[1];
      if (seen.has(id)) continue;
      const images = [];
      for (const img of item.matchAll(/<img\b[^>]*\bsrc=["']([^"']+)["']/gi)) {
        const resolved = resolveUrl(img[1], baseUrl);
        if (resolved) pushUnique(images, resolved);
      }
      const card = {
        id,
        sourceUrl: detailUrl(id, baseUrl),
        code: codeFromImagePath(images.join(" ")),
        title: textOf(/<h4\b[^>]*>([\s\S]*?)<\/h4>/i.exec(item)?.[1] || ""),
        releaseDate: parseDateText(
          textOf(/<div\b[^>]*class=["'][^"']*\bdate\b[^"']*["'][^>]*>([\s\S]*?)<\/div>/i.exec(item)?.[1] || ""),
        ),
        coverUrl: images[0] || "",
        sampleImages: images.slice(1),
      };
      if (!card.title && !card.code) continue;
      seen.add(id);
      cards.push(card);
    }
  }
  return cards;
}

/** 详情页：<li><strong>字段名</strong><div class="item">值</div></li> 列表。 */
function extractAttributeList(html) {
  const entries = [];
  const pattern = /<li\b[^>]*>\s*<strong\b[^>]*>([\s\S]*?)<\/strong>\s*<div\b[^>]*class=["'][^"']*\bitem\b[^"']*["'][^>]*>([\s\S]*?)<\/div>\s*<\/li>/gi;
  let match;
  while ((match = pattern.exec(String(html ?? ""))) !== null) {
    const name = textOf(match[1]).replace(/\s+/g, "");
    if (!name) continue;
    const values = [];
    for (const anchor of match[2].matchAll(/<a\b[^>]*>([\s\S]*?)<\/a>/gi)) pushUnique(values, textOf(anchor[1]));
    if (!values.length) {
      for (const part of textOf(match[2]).split(/\s*[\/／]\s*/)) pushUnique(values, part);
    }
    entries.push({ name, values, html: match[2] });
  }
  return entries;
}

function attributeValues(entries, key) {
  const entry = entries.find((item) => item.name.includes(key));
  return entry ? entry.values : [];
}

function attributeHtml(entries, key) {
  const entry = entries.find((item) => item.name.includes(key));
  return entry ? entry.html : "";
}

/** 详情页 <table class="prod_data"> 里的成对 th/td。 */
function extractSpecTable(html) {
  const block = /<table\b[^>]*class=["'][^"']*\bprod_data\b[^"']*["'][^>]*>([\s\S]*?)<\/table>/i.exec(String(html ?? ""));
  const specs = {};
  if (!block) return specs;
  const cellPattern = /<th\b[^>]*>([\s\S]*?)<\/th>\s*<td\b[^>]*>([\s\S]*?)<\/td>/gi;
  let match;
  while ((match = cellPattern.exec(block[1])) !== null) {
    const name = textOf(match[1]).replace(/\s+/g, "");
    if (name) specs[name] = textOf(match[2]);
  }
  return specs;
}

function extractGallery(html, baseUrl) {
  const source = String(html ?? "");
  const slides = /<ul\b[^>]*class=["'][^"']*\bslides\b[^"']*["'][^>]*>([\s\S]*?)<\/ul>/i.exec(source);
  const images = [];
  if (slides) {
    for (const img of slides[1].matchAll(/<img\b[^>]*\bsrc=["']([^"']+)["']/gi)) {
      const resolved = resolveUrl(img[1], baseUrl);
      if (resolved) pushUnique(images, resolved);
    }
  }
  return { coverUrl: images[0] || "", sampleImages: images.slice(1) };
}

export function parseDetail(html, pageUrl = "", baseUrl = DEFAULT_BASE_URL) {
  const source = String(html ?? "");
  const productId =
    /\/product\/detail\/(\d+)/i.exec(String(pageUrl))?.[1] || /[?&]id=(\d+)/i.exec(String(pageUrl))?.[1] || "";
  const title = textOf(/<h3\b[^>]*>([\s\S]*?)<\/h3>/i.exec(source)?.[1] || "");
  if (!title) {
    if (/Not Found|A PHP Error|エラー/i.test(source)) throw new Error(`TRANCE VIDEO 未找到商品：${productId || pageUrl}`);
    throw new Error(`TRANCE VIDEO 详情页无法识别标题：${productId || pageUrl}`);
  }

  const specs = extractSpecTable(source);
  const entries = extractAttributeList(source);
  const gallery = extractGallery(source, baseUrl);
  const code = String(specs["作品ID"] || codeFromImagePath(gallery.coverUrl) || "").trim().toUpperCase();
  const marker = extractMarker(source);
  const alias = aliasCodeFromMarker(marker);
  const codes = [];
  pushUnique(codes, code);
  pushUnique(codes, alias);

  const label = attributeValues(entries, "レーベル")[0] || "";
  const maker = attributeValues(entries, "メーカー")[0] || "";
  const actors = attributeValues(entries, "出演モデル").map((name) => ({ name }));
  const tags = [];
  for (const tag of attributeValues(entries, "カテゴリ")) pushUnique(tags, tag);

  return {
    source: info.id,
    sourceName: info.name,
    externalId: productId || code,
    sourceUrl: productId ? detailUrl(productId, baseUrl) : String(pageUrl || ""),
    code,
    codes,
    title,
    originalTitle: title,
    plot: fragmentText(/<div\b[^>]*class=["'][^"']*\bintro_text\b[^"']*["'][^>]*>([\s\S]*?)<\/div>/i.exec(source)?.[1] || ""),
    releaseDate: parseDateText(specs["掲載日"] || "") || parseDateText(/<div\b[^>]*class=["'][^"']*\bdate\b[^"']*["'][^>]*>([\s\S]*?)<\/div>/i.exec(source)?.[1] || ""),
    runtime: parseRuntime(specs["再生時間"] || ""),
    studio: "TRANCE VIDEO",
    label: "",
    series: label,
    director: "",
    rating: null,
    coverUrl: gallery.coverUrl,
    fanartUrl: gallery.sampleImages[0] || "",
    sampleImages: gallery.sampleImages,
    actors,
    tags,
    raw: {
      productId: productId || null,
      productCode: code || null,
      codes,
      marker: marker || null,
      aliasCode: alias || null,
      maker: maker || null,
      fileSize: specs["ファイル容量"] || null,
      resolution: specs["解像度"] || null,
      bitrate: specs["ビットレート"] || null,
      productStatus: textOf(/<div\b[^>]*class=["'][^"']*\bstatus\b[^"']*["'][^>]*>([\s\S]*?)<\/div>/i.exec(source)?.[1] || ""),
      detailUrl: productId ? detailUrl(productId, baseUrl) : "",
    },
  };
}

function normalizeLimit(value) {
  if (value === undefined) return 8;
  const number = Number(value);
  if (Number.isNaN(number) || number <= 0) return 0;
  return Number.isFinite(number) ? Math.floor(number) : Number.MAX_SAFE_INTEGER;
}

function compactCode(value) {
  return String(value ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
}

/** 结果排序：编号完全命中优先，其次标题包含关键词，最后按标题相似度。 */
function rankCards(cards, keyword) {
  const needle = String(keyword ?? "").trim().toLowerCase();
  const compactNeedle = compactCode(keyword);
  const scored = cards.map((card, index) => {
    let score = 0;
    if (compactNeedle && compactCode(card.code) === compactNeedle) score += 1000;
    else if (compactNeedle && compactCode(card.code).includes(compactNeedle)) score += 200;
    const title = String(card.title || "").toLowerCase();
    if (needle && title.includes(needle)) score += 100;
    if (needle && title.replace(/\s+/g, "").includes(needle.replace(/\s+/g, ""))) score += 50;
    return { card, index, score };
  });
  return scored.sort((a, b) => b.score - a.score || a.index - b.index).map((item) => item.card);
}

function normalizeRef(ref, baseUrl) {
  if (ref instanceof URL) return { url: ref.href, productId: /\/product\/detail\/(\d+)/i.exec(ref.pathname)?.[1] || "" };
  if (typeof ref === "object" && ref) {
    const raw = ref.sourceUrl || ref.url || "";
    if (raw) return normalizeRef(String(raw), baseUrl);
    const id = String(ref.externalId ?? ref.productId ?? ref.id ?? "").trim();
    if (/^\d+$/.test(id)) return { url: detailUrl(id, baseUrl), productId: id };
    return { query: id };
  }
  const value = String(ref ?? "").trim();
  if (!value) throw new Error("TRANCE VIDEO 需要商品编号、作品编号或详情页 URL");
  const numeric = /^(?:trance_video:)?(\d+)$/i.exec(value);
  if (numeric) return { url: detailUrl(numeric[1], baseUrl), productId: numeric[1] };
  if (/^https?:\/\//i.test(value) || value.startsWith("/")) {
    const absolute = resolveUrl(value, baseUrl);
    if (!absolute) throw new Error(`无效的 TRANCE VIDEO 商品引用：${value}`);
    if (!supportsUrl(absolute)) throw new Error("仅支持 trance-video.com 的 /product/detail/<id> 或 /sr/detail.php?id=<id> 页面");
    return normalizeRef(new URL(absolute), baseUrl);
  }
  return { query: value };
}

function normalizeProductCode(value) {
  const code = String(value ?? "").trim().toUpperCase();
  return PRODUCT_CODE_RE.test(code) ? code : code;
}

/**
 * 站内检索只认带连字符的完整作品编号（TR-11-0032-01）。
 * 其它来源常见紧凑写法 TR11003201、TR-11003201，这里统一成站内写法再查。
 */
function normalizeKeyword(value) {
  const raw = String(value ?? "").trim();
  const match = /^(TR|TM|TO|TX|TP)[-_]?(\d{2})[-_]?(\d{4})[-_]?(\d{2})$/i.exec(raw);
  if (!match) return raw;
  return `${match[1].toUpperCase()}-${match[2]}-${match[3]}-${match[4]}`;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function createProvider(options = {}) {
  const opts = options && typeof options === "object" ? options : {};
  const baseUrl = normalizeBaseUrl(opts.baseUrl);
  const delayMs = opts.delayMs === undefined ? DEFAULT_DELAY_MS : Number(opts.delayMs);
  if (!Number.isFinite(delayMs) || delayMs < 0) throw new RangeError("TRANCE VIDEO 的 delayMs 必须是非负数字");
  const timeoutMs = opts.timeoutMs === undefined ? DEFAULT_TIMEOUT_MS : Number(opts.timeoutMs);
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) throw new RangeError("TRANCE VIDEO 的 timeoutMs 必须是正数");
  const fetchImpl = opts.fetchImpl === undefined ? globalThis.fetch : opts.fetchImpl;
  if (typeof fetchImpl !== "function") throw new TypeError("TRANCE VIDEO 需要可用的 fetchImpl");
  const userAgent = opts.userAgent === undefined || opts.userAgent === null ? DEFAULT_USER_AGENT : String(opts.userAgent);
  const cache = opts.cache && typeof opts.cache.get === "function" && typeof opts.cache.set === "function" ? opts.cache : new Map();
  const cacheKey = (kind, id) => `trance_video:${baseUrl}:${kind}:${id}`;

  let queue = Promise.resolve();
  let lastFinishedAt = null;
  const cookies = new Map();

  function cookieHeader() {
    return [...cookies.entries()].map(([name, value]) => `${name}=${value}`).join("; ");
  }

  function storeCookies(response) {
    const headerList =
      typeof response?.headers?.getSetCookie === "function"
        ? response.headers.getSetCookie()
        : (() => {
            const single = typeof response?.headers?.get === "function" ? response.headers.get("set-cookie") : null;
            return single ? [single] : [];
          })();
    for (const header of headerList) {
      const [pair] = String(header).split(";");
      const separator = pair.indexOf("=");
      if (separator <= 0) continue;
      const name = pair.slice(0, separator).trim();
      const value = pair.slice(separator + 1).trim();
      if (name) cookies.set(name, value);
    }
  }

  async function request(url) {
    const run = queue.then(async () => {
      if (lastFinishedAt !== null) {
        const remaining = delayMs - (performance.now() - lastFinishedAt);
        if (remaining > 0) await sleep(remaining);
      }
      try {
        let current = url;
        for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
          const headers = {
            "User-Agent": userAgent,
            Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
            "Accept-Language": "ja,en;q=0.8",
          };
          const cookie = cookieHeader();
          if (cookie) headers.Cookie = cookie;
          const response = await fetchImpl(current, {
            method: "GET",
            headers,
            // 搜索会 302 到 /product/result，结果依赖下发的会话 cookie，需要手动跟随才能带上它。
            redirect: "manual",
            signal: AbortSignal.timeout(timeoutMs),
          });
          if (!response || typeof response.text !== "function") throw new Error("TRANCE VIDEO 请求失败：响应无效");
          storeCookies(response);
          const status = typeof response.status === "number" ? response.status : 200;
          const location = typeof response.headers?.get === "function" ? response.headers.get("location") : null;
          if (status >= 300 && status < 400 && location) {
            current = resolveUrl(location, current);
            if (!current) throw new Error("TRANCE VIDEO 请求失败：重定向地址无效");
            if (!ALLOWED_HOSTS.has(new URL(current).hostname.toLowerCase())) {
              throw new Error("TRANCE VIDEO 请求被重定向到站外");
            }
            continue;
          }
          if (response.ok === false || status < 200 || status >= 300) {
            const error = new Error(`TRANCE VIDEO 请求失败：HTTP ${status}${response.statusText ? ` ${response.statusText}` : ""}`);
            error.status = status;
            throw error;
          }
          return await response.text();
        }
        throw new Error("TRANCE VIDEO 请求失败：重定向次数过多");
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

  async function fetchDetail(ref) {
    const target = normalizeRef(ref, baseUrl);
    if (!target.url) {
      const found = await search(target.query, { limit: 1 });
      if (found[0]) return found[0];
      throw new Error(`TRANCE VIDEO 未找到商品：${target.query}`);
    }
    const id = target.productId || target.url;
    const key = cacheKey("detail", id);
    const cached = cache.get(key);
    if (cached) {
      return { ...cached, sampleImages: [...cached.sampleImages], actors: cached.actors.map((a) => ({ ...a })), tags: [...cached.tags] };
    }
    const html = await request(target.url);
    const work = parseDetail(html, target.url, baseUrl);
    cache.set(key, work);
    return { ...work, sampleImages: [...work.sampleImages], actors: work.actors.map((a) => ({ ...a })), tags: [...work.tags] };
  }

  async function search(query, searchOptions = {}) {
    const keyword = query === undefined || query === null ? "" : normalizeKeyword(query);
    const max = normalizeLimit(searchOptions && searchOptions.limit !== undefined ? searchOptions.limit : 8);
    if (!keyword || max === 0) return [];

    const key = cacheKey("search", keyword);
    let cards = cache.get(key);
    if (!Array.isArray(cards)) {
      const html = await request(searchUrl(keyword, baseUrl));
      cards = extractSearchCards(html, baseUrl);
      cache.set(key, cards);
    }
    // 搜索页结果可能含推荐/相关作品，先按编号与标题相关度排序再取前 N 个补全详情。
    const ranked = rankCards(cards, keyword).slice(0, Math.min(max, MAX_DETAIL_FETCH));
    const works = [];
    for (const card of ranked) {
      try {
        works.push(await fetchDetail(card.sourceUrl));
      } catch (error) {
        works.push({
          source: info.id,
          sourceName: info.name,
          externalId: card.id,
          sourceUrl: card.sourceUrl,
          code: normalizeProductCode(card.code),
          codes: card.code ? [card.code] : [],
          title: card.title || `TRANCE VIDEO #${card.id}`,
          originalTitle: card.title || `TRANCE VIDEO #${card.id}`,
          plot: "",
          releaseDate: card.releaseDate || null,
          runtime: null,
          studio: "TRANCE VIDEO",
          label: "",
          series: "",
          director: "",
          rating: null,
          coverUrl: card.coverUrl,
          fanartUrl: "",
          sampleImages: card.sampleImages,
          actors: [],
          tags: [],
          raw: {
            productId: card.id,
            productCode: card.code || null,
            codes: card.code ? [card.code] : [],
            detailUrl: card.sourceUrl,
            detailError: String(error && error.message ? error.message : error),
          },
        });
      }
    }
    return works.slice(0, max);
  }

  return { info, supportsUrl, search, fetchDetail };
}
