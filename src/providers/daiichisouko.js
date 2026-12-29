// 第壱倉庫（www.daiichisouko.com，株式会社ケーオーカンパニー运营的二手/特价 gay 视频商店）适配器。
// 仅使用 Node 内置能力。实测（2026-12）：
// - 首页会 302 到 /age_confirm.php，点「ENTER」即 GET /frontparts/age_check.php（下发 SOUKOID cookie 后 302 回首页）；
//   搜索结果页与详情页本身不校验年龄 cookie，但带上它更接近浏览器，且避免被判定为无会话访问。
// - 搜索：GET /products/list.php?mode=search&name=<关键词>&class_id=1（class_id=1 = DVD・Blu-ray）。
//   结果卡片在 div.itemdtli 的 li.cel：.thumb a（商品链接）、h3 a（标题）、p.lbl（メーカー│レーベル）、
//   .cartrank（成色 S/A/B/C 与售价）。列表页图片文件名里的品番可能是旧编号，商品代码以详情页为准。
// - 详情：GET /products/detail.php?product_id=<数字>。标题在 section.mrb20 下的 h2.tl_f，
//   其后紧跟 div.dtday（含最新入荷日）；dl 列表给出 メーカー（公司 + レーベル）、商品コード、発売日、収録時間、
//   タイプ、ジャンル；<p class="clear"> 是作品说明；主图在 a#gallery，样例图在 a[rel=gallery_group]。
// - 本站不公开出演者字段，actors 保持为空，不编造。

import { KO_PREFIXES } from "./routing.js";

export const info = Object.freeze({
  id: "daiichisouko",
  name: "第壱倉庫",
  homepage: "https://www.daiichisouko.com/",
  description:
    "第壱倉庫（daiichisouko.com）二手/特价 gay 视频通販：按关键词或品番搜索 DVD・Blu-ray，读取商品代码、标题、メーカー/レーベル、発売日、収録時間、タイプ/ジャンル、成色、售价、说明与封面。",
  mode: "按需查询",
  kind: "distributor",
  hosts: Object.freeze(["www.daiichisouko.com", "daiichisouko.com"]),
  imageHosts: Object.freeze(["www.daiichisouko.com", "daiichisouko.com"]),
  // 实测在库前缀（KO 系为主，另有 COAT / BRAVO / JUSTICE / 其他厂商的二手带）。按需补齐 KO 现行与旧前缀。
  codePrefixes: Object.freeze([
    ...KO_PREFIXES,
    "COCODV",
    "COAVDV",
    "COPGDV",
    "COPGBSD",
    "COSTDV",
    "COSDDV",
    "CORBDV",
    "CONBDV",
    "COOS",
    "KUCTDV",
    "COME",
    "KUFNDV",
    "WEWEDV",
    "WEMVDV",
    "WESMDV",
    "WESSDV",
    "WESWDV",
    "WERDDV",
    "COAT",
    "BR",
    "JUS",
    "GUILTY",
    "BWB",
    "MVS",
    "GAMS",
    "BEJ",
    "AMP",
    "TEQ",
    "STRIKE",
    "GBT",
    "KPP",
    "HNK",
    "WIG",
  ]),
  titleKeywords: Object.freeze(["第壱倉庫", "だいいちそうこ", "daiichisouko"]),
});

const DEFAULT_BASE_URL = "https://www.daiichisouko.com/";
const DEFAULT_DELAY_MS = 900;
const DEFAULT_TIMEOUT_MS = 30000;
const DEFAULT_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const ALLOWED_HOSTS = new Set(info.hosts);
const AGE_CHECK_PATH = "/frontparts/age_check.php";
const MAX_DETAIL_FETCH = 6;
const DETAIL_ID_RE = /^\d{1,10}$/;
const SALES_SUFFIX_RE = /[_-](?:DVD|BD|BLU-?RAY|DL|DOWNLOAD|WEB|RENTAL)$/i;
const MAX_REDIRECTS = 5;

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
    throw new Error("第壱倉庫 的 baseUrl 不是有效 URL");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error("第壱倉庫 的 baseUrl 仅支持 http/https");
  if (!ALLOWED_HOSTS.has(url.hostname.toLowerCase())) throw new Error("第壱倉庫 仅支持 daiichisouko.com");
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
  return /^\/products\/detail\.php$/i.test(parsed.pathname) && DETAIL_ID_RE.test(String(parsed.searchParams.get("product_id") || ""));
}

function searchUrl(keyword, baseUrl) {
  const url = new URL("/products/list.php", baseUrl);
  url.searchParams.set("mode", "search");
  url.searchParams.set("name", String(keyword));
  // class_id=1 限定 DVD・Blu-ray，排除グッズ。
  url.searchParams.set("class_id", "1");
  return url.href;
}

function detailUrl(productId, baseUrl) {
  const url = new URL("/products/detail.php", baseUrl);
  url.searchParams.set("product_id", String(productId));
  return url.href;
}

function normalizeCode(value) {
  let code = String(value ?? "").trim().toUpperCase();
  while (SALES_SUFFIX_RE.test(code)) code = code.replace(SALES_SUFFIX_RE, "");
  return code;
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
  const minutes = /(\d+)\s*分/.exec(String(value ?? ""));
  if (minutes) {
    const n = Number(minutes[1]);
    return n > 0 ? n : null;
  }
  const hours = /(\d+(?:\.\d+)?)\s*時間/.exec(String(value ?? ""));
  if (hours) {
    const n = Math.round(Number(hours[1]) * 60);
    return n > 0 ? n : null;
  }
  return null;
}

/** 搜索结果卡片：div.itemdtli → li.cel。 */
export function extractSearchCards(html, baseUrl = DEFAULT_BASE_URL) {
  const cards = [];
  const seen = new Set();
  const source = String(html ?? "");
  // 卡片内部还有 <li class="cls"> 等嵌套列表，不能靠第一个 </li> 截断，改为按卡片起点切片。
  const starts = [...source.matchAll(/<li\b[^>]*class=["'][^"']*\bcel\b[^"']*["'][^>]*>/gi)];
  for (let index = 0; index < starts.length; index += 1) {
    const begin = starts[index].index + starts[index][0].length;
    const end = index + 1 < starts.length ? starts[index + 1].index : source.length;
    const inner = source.slice(begin, end);
    const link = /href=["']\/products\/detail\.php\?product_id=(\d+)["']/i.exec(inner);
    if (!link) continue;
    const id = link[1];
    if (seen.has(id)) continue;
    const title = textOf(/<h3\b[^>]*>([\s\S]*?)<\/h3>/i.exec(inner)?.[1] || "");
    const labelText = textOf(/<p\b[^>]*class=["'][^"']*\blbl\b[^"']*["'][^>]*>([\s\S]*?)<\/p>/i.exec(inner)?.[1] || "");
    const [maker = "", label = ""] = labelText.split(/[│｜|]/).map((part) => part.trim());
    const image = /<img\b[^>]*\bsrc=["']([^"']+)["']/i.exec(inner);
    const rank = textOf(/<li\b[^>]*class=["'][^"']*\bcls\b[^"']*["'][^>]*>([\s\S]*?)<\/li>/i.exec(inner)?.[1] || "");
    const price = textOf(/<li\b[^>]*class=["'][^"']*\bprc\b[^"']*["'][^>]*>([\s\S]*?)<\/li>/i.exec(inner)?.[1] || "");
    const coverUrl = image ? resolveUrl(image[1], baseUrl) : "";
    if (!title) continue;
    seen.add(id);
    cards.push({
      id,
      sourceUrl: detailUrl(id, baseUrl),
      title,
      maker,
      label,
      rank,
      price,
      coverUrl,
    });
  }
  return cards;
}

/** 详情页 dl 列表：<dt><p>字段名</p></dt><dd>值</dd>。 */
function extractFieldList(html) {
  const fields = [];
  const pattern = /<dl\b[^>]*>([\s\S]*?)<\/dl>/gi;
  let match;
  while ((match = pattern.exec(String(html ?? ""))) !== null) {
    const name = textOf(/<dt\b[^>]*>([\s\S]*?)<\/dt>/i.exec(match[1])?.[1] || "").replace(/\s+/g, "");
    const valueHtml = /<dd\b[^>]*>([\s\S]*?)<\/dd>/i.exec(match[1])?.[1] || "";
    if (name) fields.push({ name, html: valueHtml });
  }
  return fields;
}

function fieldHtml(fields, key) {
  return fields.find((field) => field.name.includes(key))?.html || "";
}

function anchorList(fragment) {
  const items = [];
  for (const match of String(fragment ?? "").matchAll(/<a\b[^>]*>([\s\S]*?)<\/a>/gi)) {
    const text = textOf(match[1]);
    if (text) items.push(text);
  }
  return items;
}

export function parseDetail(html, pageUrl = "", baseUrl = DEFAULT_BASE_URL) {
  const source = String(html ?? "");
  const pageId = /[?&]product_id=(\d+)/i.exec(String(pageUrl))?.[1] || "";
  // 标题：取 div.dtday（最新入荷日）之前的最后一个 h2——详情页里导航/搜索菜单的 h2 都在它前面，
  // 不能用一个可跨 h2 的正则去凑「h2 后紧跟 dtday」，否则会把「DVD･Blu-ray検索」和标题连在一起。
  const dtdayIndex = source.search(/<div\b[^>]*class=["'][^"']*\bdtday\b/i);
  let title = "";
  for (const match of source.matchAll(/<h2\b[^>]*>([\s\S]*?)<\/h2>/gi)) {
    if (dtdayIndex >= 0 && match.index > dtdayIndex) break;
    const value = textOf(match[1]);
    if (value) title = value;
  }
  if (!title) {
    if (/商品は見つかりません|該当する商品|エラー/i.test(source)) throw new Error(`第壱倉庫 未找到商品：${pageId || pageUrl}`);
    throw new Error(`第壱倉庫 详情页无法识别标题：${pageId || pageUrl}`);
  }

  const fields = extractFieldList(source);
  const makerHtml = fieldHtml(fields, "メーカー");
  const company = [];
  const labels = [];
  for (const anchor of String(makerHtml).matchAll(/<a\b[^>]*href=["'][^"']*company_id=\d+[^"']*["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    pushUnique(company, textOf(anchor[1]));
  }
  for (const anchor of String(makerHtml).matchAll(/<a\b[^>]*href=["'][^"']*label_id=\d+[^"']*["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    pushUnique(labels, textOf(anchor[1]));
  }
  const code = normalizeCode(textOf(fieldHtml(fields, "商品コード")));
  const tags = [];
  for (const key of ["タイプ", "ジャンル"]) {
    for (const tag of anchorList(fieldHtml(fields, key))) pushUnique(tags, tag);
  }

  const gallery = /<a\b[^>]*href=["']([^"']*\/upload\/save_image\/[^"']+)["'][^>]*\bid=["']gallery["'][^>]*>/i.exec(source)
    || /<a\b[^>]*\bid=["']gallery["'][^>]*href=["']([^"']*\/upload\/save_image\/[^"']+)["'][^>]*>/i.exec(source);
  let coverUrl = resolveUrl(gallery?.[1] || "", baseUrl);
  const sampleImages = [];
  for (const match of source.matchAll(/<a\b[^>]*href=["']([^"']*\/upload\/save_image\/[^"']+)["'][^>]*rel=["']gallery_group["'][^>]*>/gi)) {
    const url = resolveUrl(match[1], baseUrl);
    if (url && url !== coverUrl) pushUnique(sampleImages, url);
  }
  if (!coverUrl) {
    const thumb = /<div\b[^>]*class=["'][^"']*\bthumb\b[^"']*["'][^>]*>[\s\S]*?<img\b[^>]*\bsrc=["']([^"']+)["']/i.exec(source);
    if (thumb) coverUrl = resolveUrl(thumb[1], baseUrl);
  }

  const plotMatch = /<p\b[^>]*class=["'][^"']*\bclear\b[^"']*["'][^>]*>([\s\S]*?)<\/p>/i.exec(source);
  const plot = plotMatch ? fragmentText(plotMatch[1]) : "";
  const arrival = /最新入荷日\s*([\d./-]+)/.exec(textOf(source))?.[1] || "";
  const rankLabel = textOf(/<div\b[^>]*class=["'][^"']*\bcartrank\b[^"']*["'][^>]*>[\s\S]*?<li\b[^>]*class=["'][^"']*\bcls\b[^"']*["'][^>]*>([\s\S]*?)<\/li>/i.exec(source)?.[1] || "");
  const price = textOf(/<div\b[^>]*class=["'][^"']*\bcartrank\b[^"']*["'][^>]*>[\s\S]*?<li\b[^>]*class=["'][^"']*\bprc\b[^"']*["'][^>]*>([\s\S]*?)<\/li>/i.exec(source)?.[1] || "");

  return {
    source: info.id,
    sourceName: info.name,
    externalId: pageId || code,
    sourceUrl: pageId ? detailUrl(pageId, baseUrl) : String(pageUrl || ""),
    code,
    codes: code ? [code] : [],
    title,
    originalTitle: title,
    plot,
    releaseDate: parseDateText(textOf(fieldHtml(fields, "発売日"))),
    runtime: parseRuntime(textOf(fieldHtml(fields, "収録時間"))),
    studio: company[0] || "",
    label: labels[0] || "",
    series: "",
    director: "",
    rating: null,
    coverUrl,
    fanartUrl: sampleImages[0] || "",
    sampleImages,
    // 本站不公开出演者。
    actors: [],
    tags,
    raw: {
      productId: pageId || null,
      productCode: code || null,
      codes: code ? [code] : [],
      maker: company[0] || null,
      makerLabel: labels[0] || null,
      arrivalDate: parseDateText(arrival) || null,
      rank: rankLabel || null,
      price: price || null,
      detailUrl: pageId ? detailUrl(pageId, baseUrl) : "",
    },
  };
}

function normalizeLimit(value) {
  if (value === undefined) return 8;
  const number = Number(value);
  if (Number.isNaN(number) || number <= 0) return 0;
  return Number.isFinite(number) ? Math.floor(number) : Number.MAX_SAFE_INTEGER;
}

/** 结果排序：标题包含关键词优先，其次品番/厂牌匹配。 */
function rankCards(cards, keyword) {
  const needle = String(keyword ?? "").trim().toLowerCase().replace(/[\s\-_]/g, "");
  const scored = cards.map((card, index) => {
    const title = String(card.title || "").toLowerCase().replace(/[\s\-_]/g, "");
    const label = String(card.label || "").toLowerCase().replace(/[\s\-_]/g, "");
    let score = 0;
    if (needle && title.includes(needle)) score += 100;
    if (needle && label.includes(needle)) score += 20;
    if (needle && title.replace(/part\d+/g, "").includes(needle)) score += 10;
    return { card, index, score };
  });
  return scored.sort((a, b) => b.score - a.score || a.index - b.index).map((item) => item.card);
}

function normalizeRef(ref, baseUrl) {
  if (ref instanceof URL) {
    const id = /[?&]product_id=(\d+)/i.exec(ref.href)?.[1] || "";
    return { url: ref.href, productId: id };
  }
  if (typeof ref === "object" && ref) {
    const raw = ref.sourceUrl || ref.url || "";
    if (raw) return normalizeRef(String(raw), baseUrl);
    const id = String(ref.externalId ?? ref.productId ?? ref.id ?? "").trim();
    if (DETAIL_ID_RE.test(id)) return { url: detailUrl(id, baseUrl), productId: id };
    return { query: id };
  }
  const value = String(ref ?? "").trim();
  if (!value) throw new Error("第壱倉庫 需要商品编号或详情页 URL");
  const numeric = /^(?:daiichisouko:)?(\d{1,10})$/i.exec(value);
  if (numeric) return { url: detailUrl(numeric[1], baseUrl), productId: numeric[1] };
  if (/^https?:\/\//i.test(value) || value.startsWith("/")) {
    const absolute = resolveUrl(value, baseUrl);
    if (!absolute) throw new Error(`无效的第壱倉庫 商品引用：${value}`);
    if (!supportsUrl(absolute)) throw new Error("仅支持 daiichisouko.com 的 /products/detail.php?product_id=<id> 页面");
    return normalizeRef(new URL(absolute), baseUrl);
  }
  return { query: value };
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function createProvider(options = {}) {
  const opts = options && typeof options === "object" ? options : {};
  const baseUrl = normalizeBaseUrl(opts.baseUrl);
  const delayMs = opts.delayMs === undefined ? DEFAULT_DELAY_MS : Number(opts.delayMs);
  if (!Number.isFinite(delayMs) || delayMs < 0) throw new RangeError("第壱倉庫 的 delayMs 必须是非负数字");
  const timeoutMs = opts.timeoutMs === undefined ? DEFAULT_TIMEOUT_MS : Number(opts.timeoutMs);
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) throw new RangeError("第壱倉庫 的 timeoutMs 必须是正数");
  const fetchImpl = opts.fetchImpl === undefined ? globalThis.fetch : opts.fetchImpl;
  if (typeof fetchImpl !== "function") throw new TypeError("第壱倉庫 需要可用的 fetchImpl");
  const userAgent = opts.userAgent === undefined || opts.userAgent === null ? DEFAULT_USER_AGENT : String(opts.userAgent);
  const cache = opts.cache && typeof opts.cache.get === "function" && typeof opts.cache.set === "function" ? opts.cache : new Map();
  const cacheKey = (kind, id) => `daiichisouko:${baseUrl}:${kind}:${id}`;

  let queue = Promise.resolve();
  let lastFinishedAt = null;
  const cookies = new Map();
  let ageConfirmed = false;

  function cookieHeader() {
    return [...cookies.entries()].map(([name, value]) => `${name}=${value}`).join("; ");
  }

  function storeCookies(response) {
    const list =
      typeof response?.headers?.getSetCookie === "function"
        ? response.headers.getSetCookie()
        : (() => {
            const single = typeof response?.headers?.get === "function" ? response.headers.get("set-cookie") : null;
            return single ? [single] : [];
          })();
    for (const header of list) {
      const [pair] = String(header).split(";");
      const separator = pair.indexOf("=");
      if (separator <= 0) continue;
      cookies.set(pair.slice(0, separator).trim(), pair.slice(separator + 1).trim());
    }
  }

  async function rawRequest(url) {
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
          redirect: "manual",
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (!response || typeof response.text !== "function") throw new Error("第壱倉庫 请求失败：响应无效");
        storeCookies(response);
        const status = typeof response.status === "number" ? response.status : 200;
        const location = typeof response.headers?.get === "function" ? response.headers.get("location") : null;
        if (status >= 300 && status < 400 && location) {
          current = resolveUrl(location, current);
          if (!current) throw new Error("第壱倉庫 请求失败：重定向地址无效");
          if (!ALLOWED_HOSTS.has(new URL(current).hostname.toLowerCase())) {
            throw new Error("第壱倉庫 请求被重定向到站外");
          }
          continue;
        }
        if (response.ok === false || status < 200 || status >= 300) {
          const error = new Error(`第壱倉庫 请求失败：HTTP ${status}${response.statusText ? ` ${response.statusText}` : ""}`);
          error.status = status;
          throw error;
        }
        return await response.text();
      }
      throw new Error("第壱倉庫 请求失败：重定向次数过多");
    } finally {
      lastFinishedAt = performance.now();
    }
  }

  function enqueue(task) {
    const run = queue.then(task);
    queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  async function confirmAge() {
    if (ageConfirmed) return;
    ageConfirmed = true;
    try {
      // 与浏览器点「ENTER」一致：GET 年龄确认接口，拿 SOUKOID 会话 cookie。
      await rawRequest(new URL(AGE_CHECK_PATH, baseUrl).href);
    } catch {
      // 年龄确认失败不阻断公开页访问：搜索/详情本身不依赖 cookie。
    }
  }

  async function request(url) {
    return enqueue(async () => {
      await confirmAge();
      return rawRequest(url);
    });
  }

  async function fetchDetail(ref) {
    const target = normalizeRef(ref, baseUrl);
    if (!target.url) {
      const found = await search(target.query, { limit: 1 });
      if (found[0]) return found[0];
      throw new Error(`第壱倉庫 未找到商品：${target.query}`);
    }
    const id = target.productId || target.url;
    const key = cacheKey("detail", id);
    const cached = cache.get(key);
    if (cached) return { ...cached, sampleImages: [...cached.sampleImages], tags: [...cached.tags], actors: [] };
    const html = await request(target.url);
    const work = parseDetail(html, target.url, baseUrl);
    cache.set(key, work);
    return { ...work, sampleImages: [...work.sampleImages], tags: [...work.tags], actors: [] };
  }

  async function search(query, searchOptions = {}) {
    const keyword = query === undefined || query === null ? "" : String(query).trim();
    const max = normalizeLimit(searchOptions && searchOptions.limit !== undefined ? searchOptions.limit : 8);
    if (!keyword || max === 0) return [];

    const key = cacheKey("search", keyword);
    let cards = cache.get(key);
    if (!Array.isArray(cards)) {
      const html = await request(searchUrl(keyword, baseUrl));
      cards = extractSearchCards(html, baseUrl);
      cache.set(key, cards);
    }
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
          code: "",
          codes: [],
          title: card.title || `第壱倉庫 #${card.id}`,
          originalTitle: card.title || `第壱倉庫 #${card.id}`,
          plot: "",
          releaseDate: null,
          runtime: null,
          studio: card.maker || "",
          label: card.label || "",
          series: "",
          director: "",
          rating: null,
          coverUrl: card.coverUrl || "",
          fanartUrl: "",
          sampleImages: [],
          actors: [],
          tags: [],
          raw: {
            productId: card.id,
            detailUrl: card.sourceUrl,
            rank: card.rank || null,
            price: card.price || null,
            detailError: String(error && error.message ? error.message : error),
          },
        });
      }
    }
    return works.slice(0, max);
  }

  return { info, supportsUrl, search, fetchDetail };
}
