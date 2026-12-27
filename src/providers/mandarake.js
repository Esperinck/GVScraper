// まんだらけ（Mandarake）通販公开页面适配器。仅使用 Node 内置能力。
//
// 实测（2026-12，访问 order.mandarake.co.jp）：
// - order.mandarake.co.jp 不带会话 cookie 时 302 回 https://www.mandarake.co.jp/；
//   先 GET https://www.mandarake.co.jp/index2.html 取到 tr_mndrk_user 后，搜索/详情页均可直接读取。
//   这是普通浏览器访问首页就会拿到的 cookie，不需要登录。
// - 关键词搜索：GET /order/listPage/list?keyword=<关键词>[&page=<n>]，服务端渲染；
//   结果卡片在 .thumlarge 内，形如 div.block[data-adult][data-itemidx]，含 店铺/商品番号/标题/价格/图片。
// - 成人商品：公开 HTML 即含标题、图片、价格；卡片带 data-adult="1"，详情页标 <strong>R18+</strong>。
//   站点年龄确认（content/lib/adultConfirm.js）只在浏览器端把链接改指 #adult_confirm 并写
//   adult_confirm cookie，不影响服务端 HTML。本适配器不设置该 cookie，也不处理登录/验证码。
// - 搜索只匹配标题，不匹配番号：实测 keyword=KPP-1132 / KPAN030 / HUNK-190 均返回「検索結果 0」。
//   详情页字段只有 発送店舗 / 商品番号（店铺库存号）/ 販売価格(meta) / 商品情報(R18+ 与标签) /
//   商品状態 / カテゴリ / 大きさ / 图片；没有 メーカー・型番・発売日・出演者・収録時間。
//   因此 code 恒为空字符串，本来源只能作为「标题关键词」的二手分销来源，不参与按番号路由。

export const info = Object.freeze({
  id: "mandarake",
  name: "まんだらけ Mandarake",
  homepage: "https://order.mandarake.co.jp/order/",
  description:
    "まんだらけ通販（中古影像/书籍/周边）公开目录：按标题关键词检索，解析标题、价格、发货店铺、商品状态、分类标签、R18+ 标记与封面/样例图。站点搜索不按番号匹配，也无メーカー・型番・発売日字段，code 始终为空，仅适合作标题关键词的二手分销来源。",
  mode: "按需查询",
  kind: "distributor",
  hosts: Object.freeze(["order.mandarake.co.jp", "www.mandarake.co.jp"]),
  // 站点没有番号检索，codePrefixes 必须为空，避免被放进按番号路由而被白白请求。
  codePrefixes: Object.freeze([]),
  // 仅当文件名标题本身写明「ゲイDVD」或店名时才参与标题路由；其余场景只在手动关键词搜索时使用。
  titleKeywords: Object.freeze(["ゲイDVD", "まんだらけ", "Mandarake"]),
});

const DEFAULT_BASE_URL = "https://order.mandarake.co.jp";
// 首页（www）负责下发访问 order 子域所需的 tr_mndrk_user cookie。
const PRIME_URL = "https://www.mandarake.co.jp/index2.html";
const SESSION_COOKIE_NAME = "tr_mndrk_user";
const DEFAULT_DELAY_MS = 900;
const DEFAULT_TIMEOUT_MS = 30000;
const DEFAULT_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const ALLOWED_HOSTS = new Set(info.hosts);
const DETAIL_PATH = "/order/detailPage/item";
const LIST_PATH = "/order/listPage/list";
// 商品 ID 为 10 位数字（如 1358754591），放宽到 6~12 位以兼容旧商品。
const ITEM_CODE_RE = /^\d{6,12}$/;
// 列表页默认一页 48 件；只取第一页，避免无谓翻页。
const MAX_RESULTS = 48;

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
  hellip: "…",
  mdash: "—",
  ndash: "–",
  laquo: "«",
  raquo: "»",
  middot: "·",
  times: "×",
  yen: "¥",
  ensp: " ",
  emsp: " ",
  thinsp: " ",
  bull: "•",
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

function collapseWhitespace(value) {
  return String(value ?? "")
    .replace(/\u00a0/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function htmlToText(fragment) {
  const withoutComments = String(fragment ?? "").replace(/<!--[\s\S]*?-->/g, " ");
  const withoutScripts = withoutComments.replace(/<(script|style|noscript|template)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, " ");
  return collapseWhitespace(decodeEntities(withoutScripts.replace(/<[^>]*>/g, " ")));
}

function getAttribute(attrs, name) {
  const pattern = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'=<>\`]+))`, "i");
  const match = pattern.exec(String(attrs ?? ""));
  if (!match) return "";
  return decodeEntities(match[1] ?? match[2] ?? match[3] ?? "");
}

function extractAnchors(fragment) {
  const anchors = [];
  const pattern = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
  let match;
  while ((match = pattern.exec(String(fragment ?? ""))) !== null) {
    anchors.push({ attrs: match[1], html: match[2], href: getAttribute(match[1], "href"), text: htmlToText(match[2]) });
  }
  return anchors;
}

function safeUrl(value, baseUrl) {
  try {
    return new URL(String(value ?? "").trim(), baseUrl);
  } catch {
    return null;
  }
}

function resolveHttpUrl(value, baseUrl) {
  const raw = String(value ?? "").trim();
  if (!raw) return "";
  const url = safeUrl(raw, baseUrl);
  return url && (url.protocol === "http:" || url.protocol === "https:") ? url.href : "";
}

function pushUnique(list, value) {
  const text = collapseWhitespace(value);
  if (text && !list.includes(text)) list.push(text);
  return list;
}

function metaContentByItemprop(html, itemprop) {
  const pattern = /<meta\b([^>]*)>/gi;
  let match;
  const target = String(itemprop ?? "").toLowerCase();
  while ((match = pattern.exec(String(html ?? ""))) !== null) {
    if (getAttribute(match[1], "itemprop").toLowerCase() === target) {
      return getAttribute(match[1], "content");
    }
  }
  return "";
}

function normalizeBaseUrl(value) {
  const raw =
    value === undefined || value === null || String(value).trim() === "" ? DEFAULT_BASE_URL : String(value).trim();
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("Mandarake 的 baseUrl 不是有效 URL");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("Mandarake 的 baseUrl 仅支持 http/https");
  }
  url.hash = "";
  url.search = "";
  return url.href.replace(/\/+$/, "");
}

function detailUrlFor(itemCode, baseUrl) {
  const url = new URL(DETAIL_PATH, baseUrl);
  url.searchParams.set("itemCode", itemCode);
  return url.href;
}

function listUrlFor(keyword, baseUrl) {
  const url = new URL(LIST_PATH, baseUrl);
  url.searchParams.set("keyword", keyword);
  return url.href;
}

function isValidItemCode(value) {
  return typeof value === "string" && ITEM_CODE_RE.test(value);
}

function parseProductRef(ref, baseUrl) {
  let value = ref;
  if (value && typeof value === "object" && !(value instanceof URL)) {
    value = typeof value.externalId === "string" ? value.externalId : "";
  }
  if (value instanceof URL) value = value.href;
  if (typeof value !== "string") throw new TypeError("Mandarake 需要商品编号或详情页 URL 字符串");
  const raw = value.trim();
  if (!raw) throw new Error("Mandarake 需要商品编号或详情页 URL");
  if (ITEM_CODE_RE.test(raw)) return raw;

  const looksLikeUrl = /^[a-z][a-z0-9+.-]*:/i.test(raw) || raw.startsWith("/") || raw.includes("itemCode=");
  if (!looksLikeUrl) throw new Error(`无效的 Mandarake 商品引用：${raw}`);
  const url = safeUrl(raw, baseUrl);
  if (!url) throw new Error(`无效的 Mandarake 商品引用：${raw}`);
  if (!supportsUrl(url.href)) throw new Error("仅支持 order.mandarake.co.jp / www.mandarake.co.jp 的 Mandarake URL");
  if (url.pathname.replace(/\/+$/, "") !== DETAIL_PATH) {
    throw new Error("仅支持 /order/detailPage/item 商品详情页 URL");
  }
  const itemCode = String(url.searchParams.get("itemCode") ?? "").trim();
  if (!isValidItemCode(itemCode)) throw new Error("Mandarake 详情页 URL 缺少有效的 itemCode");
  return itemCode;
}

export function supportsUrl(url) {
  if (typeof url !== "string" && !(url instanceof URL)) return false;
  const parsed = safeUrl(String(url).trim(), undefined);
  if (!parsed || (parsed.protocol !== "http:" && parsed.protocol !== "https:")) return false;
  if (parsed.username || parsed.password) return false;
  return ALLOWED_HOSTS.has(parsed.hostname.toLowerCase());
}

function parseYen(value) {
  const text = String(value ?? "")
    .normalize("NFKC")
    .replace(/,/g, "");
  const match = /(\d+)\s*円/.exec(text) || /(\d+)/.exec(text);
  if (!match) return null;
  const number = Number(match[1]);
  return Number.isFinite(number) ? number : null;
}

function cleanTitle(rawTitle) {
  return collapseWhitespace(rawTitle);
}

// ---------- 列表页 ----------

function extractListItems(html, baseUrl) {
  const works = [];
  const seen = new Set();
  const container = /<div\b[^>]*class\s*=\s*["'][^"']*\bthumlarge\b[^"']*["'][^>]*>([\s\S]*?)<\/div><!--\s*\/itemlist\s*-->/i.exec(
    String(html ?? ""),
  );
  const scope = container ? container[1] : String(html ?? "");

  const blockPattern = /<div\b([^>]*)>([\s\S]*?)<\/div>\s*<!--\s*\/block\s*-->/gi;
  let blockMatch;
  while ((blockMatch = blockPattern.exec(scope)) !== null) {
    const attrs = blockMatch[1];
    const body = blockMatch[2];
    if (!/(?:^|\s)block(?:\s|$)/.test(getAttribute(attrs, "class"))) continue;
    const itemCode = getAttribute(attrs, "data-itemidx").trim();
    if (!isValidItemCode(itemCode) || seen.has(itemCode)) continue;

    const titleMatch = /<div\b[^>]*class\s*=\s*["']title["'][^>]*>[\s\S]*?<a\b[^>]*>([\s\S]*?)<\/a>/i.exec(body);
    const title = cleanTitle(titleMatch ? htmlToText(titleMatch[1]) : "");
    if (!title) continue;

    const shopMatch = /<p\b[^>]*class\s*=\s*["']shop["'][^>]*>([\s\S]*?)<\/p>/i.exec(body);
    const itemNumberMatch = /<p\b[^>]*class\s*=\s*["']itemno["'][^>]*>([\s\S]*?)<\/p>/i.exec(body);
    const stockMatch = /<p\b[^>]*class\s*=\s*["']stock["'][^>]*>([\s\S]*?)<\/p>/i.exec(body);
    const priceMatch = /<div\b[^>]*class\s*=\s*["']price["'][^>]*>[\s\S]*?<p\b[^>]*>([\s\S]*?)<\/p>/i.exec(body);
    const imageMatch = /<div\b[^>]*class\s*=\s*["']pic["'][^>]*>[\s\S]*?<img\b([^>]*)>/i.exec(body);

    const priceText = priceMatch ? htmlToText(priceMatch[1]) : "";
    const normalizedPrice = priceText.normalize("NFKC");
    const price = parseYen(normalizedPrice);
    const taxMatch = /税込\s*([\d,]+)\s*円/.exec(normalizedPrice);
    const priceTaxIncluded = taxMatch ? Number(taxMatch[1].replace(/,/g, "")) : null;
    const soldOut = /class\s*=\s*["'][^"']*\bsoldout\b/i.test(body) || /売り切れ/.test(body);
    const imageAttrs = imageMatch ? imageMatch[1] : "";
    const imageSrc = getAttribute(imageAttrs, "src") || getAttribute(imageAttrs, "data-src") || getAttribute(imageAttrs, "data-original");
    const coverUrl = resolveHttpUrl(imageSrc, baseUrl);

    seen.add(itemCode);
    works.push({
      source: info.id,
      externalId: itemCode,
      sourceUrl: detailUrlFor(itemCode, baseUrl),
      code: "",
      title,
      originalTitle: title,
      plot: "",
      releaseDate: null,
      runtime: null,
      studio: "",
      label: "",
      series: "",
      director: "",
      rating: null,
      coverUrl,
      fanartUrl: "",
      sampleImages: [],
      actors: [],
      tags: [],
      raw: {
        itemCode,
        adult: getAttribute(attrs, "data-adult") === "1",
        soldOut,
        shop: shopMatch ? htmlToText(shopMatch[1]) : "",
        itemNumber: itemNumberMatch ? htmlToText(itemNumberMatch[1]) : "",
        stock: stockMatch ? htmlToText(stockMatch[1]) : "",
        price,
        priceTaxIncluded,
        rawTitle: title,
      },
    });
  }
  return works;
}

// ---------- 相关性排序（站点自身搜索对空格分词较宽松，这里再按标题收紧一次） ----------

function fold(value) {
  return String(value ?? "")
    .normalize("NFKC")
    .trim()
    .toLowerCase();
}

function compact(value) {
  return fold(value).replace(/[^\p{L}\p{N}]+/gu, "");
}

function queryTerms(query) {
  const terms = new Set();
  for (const token of fold(query).split(/\s+/)) {
    if (!token) continue;
    terms.add(token);
    // 「ゲイDVD」「HUNK-190」这类混写词再拆成脚本片段，提高命中「アダルトDVD ゲイ」这类标题的概率。
    for (const part of token.match(/[a-z0-9]+|[^\sa-z0-9]+/g) || []) {
      if (compact(part).length >= 2) terms.add(part);
    }
  }
  return [...terms];
}

function bigramCounts(text) {
  const counts = new Map();
  for (let index = 0; index < text.length - 1; index += 1) {
    const gram = text.slice(index, index + 2);
    counts.set(gram, (counts.get(gram) || 0) + 1);
  }
  return counts;
}

function diceSimilarity(a, b) {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const left = bigramCounts(a);
  const right = bigramCounts(b);
  let overlap = 0;
  let totalLeft = 0;
  let totalRight = 0;
  for (const count of left.values()) totalLeft += count;
  for (const count of right.values()) totalRight += count;
  if (!totalLeft || !totalRight) return 0;
  for (const [gram, count] of left) {
    const other = right.get(gram);
    if (other) overlap += Math.min(count, other);
  }
  return (2 * overlap) / (totalLeft + totalRight);
}

function relevanceScore(work, query) {
  const q = fold(query);
  const qCompact = compact(query);
  if (!qCompact) return 0;
  const title = fold(work.title);
  const titleCompact = compact(work.title);
  let score = 0;

  if (title === q) score += 1200;
  else if (title.startsWith(q)) score += 800;
  else if (title.includes(q)) score += 600;
  if (titleCompact === qCompact) score += 1000;
  else if (qCompact.length >= 2 && titleCompact.includes(qCompact)) score += 500;

  for (const term of queryTerms(query)) {
    const termCompact = compact(term);
    if (!termCompact) continue;
    if (title.includes(term)) score += 120;
    else if (termCompact.length >= 2 && titleCompact.includes(termCompact)) score += 80;
  }
  score += Math.round(diceSimilarity(qCompact, titleCompact) * 400);
  return score;
}

function rankWorks(works, query) {
  return works
    .map((work, index) => ({ work, index, score: relevanceScore(work, query) }))
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map((entry) => entry.work);
}

// ---------- 详情页 ----------

function extractDetailTitle(html) {
  const match = /<h1\b[^>]*>([\s\S]*?)<\/h1>/i.exec(String(html ?? ""));
  if (!match) return "";
  // h1 里可能夹带站内角标（如 <span class="new_arrival">新着商品</span>），不是标题的一部分。
  const withoutBadges = match[1].replace(/<span\b[^>]*class\s*=\s*["'][^"']*\bnew_arrival\b[^"']*["'][^>]*>[\s\S]*?<\/span>/gi, " ");
  return cleanTitle(htmlToText(withoutBadges));
}

function extractStatusBlock(html) {
  const match = /<div\b[^>]*class\s*=\s*["']status["'][^>]*>([\s\S]*?)<\/div>/i.exec(String(html ?? ""));
  return match ? match[1] : "";
}

function extractTags(statusHtml, baseUrl) {
  const tags = [];
  for (const anchor of extractAnchors(statusHtml)) {
    const url = safeUrl(anchor.href, baseUrl);
    if (!url || !/\/order\/listPage\/serchKeyWord$/i.test(url.pathname)) continue;
    pushUnique(tags, anchor.text);
  }
  return tags;
}

function extractCondition(html) {
  const match = /<tr\b[^>]*class\s*=\s*["']condition["'][^>]*>[\s\S]*?<td\b[^>]*>([\s\S]*?)<\/td>/i.exec(
    String(html ?? ""),
  );
  return match ? htmlToText(match[1]) : "";
}

function extractCategories(html, baseUrl) {
  const categories = [];
  const row = /<tr\b[^>]*class\s*=\s*["']category_path["'][^>]*>([\s\S]*?)<\/tr>/i.exec(String(html ?? ""));
  if (!row) return categories;
  for (const anchor of extractAnchors(row[1])) {
    const url = safeUrl(anchor.href, baseUrl);
    if (!url || !url.searchParams.has("categoryCode")) continue;
    pushUnique(categories, anchor.text);
  }
  return categories;
}

function extractPackageSize(html) {
  const match = /<tr\b[^>]*class\s*=\s*["']size["'][^>]*>[\s\S]*?<td\b[^>]*>([\s\S]*?)<\/td>/i.exec(String(html ?? ""));
  return match ? htmlToText(match[1]) : "";
}

function extractImages(html, baseUrl) {
  let coverUrl = "";
  const main = /<img\b[^>]*id\s*=\s*["']elevate_zoom["'][^>]*>/i.exec(String(html ?? ""));
  if (main) coverUrl = resolveHttpUrl(getAttribute(main[0], "src"), baseUrl);

  const gallery = [];
  const pattern = /<a\b([^>]*class\s*=\s*["'][^"']*\belevatezoom-gallery\b[^"']*["'][^>]*)>/gi;
  let match;
  while ((match = pattern.exec(String(html ?? ""))) !== null) {
    const url = resolveHttpUrl(getAttribute(match[1], "data-image") || getAttribute(match[1], "href"), baseUrl);
    if (url && !gallery.includes(url)) gallery.push(url);
  }
  if (!coverUrl && gallery.length) coverUrl = gallery[0];
  return { coverUrl, sampleImages: gallery.filter((url) => url !== coverUrl) };
}

function parseDetailHtml(html, itemCode, baseUrl) {
  const rawTitle = extractDetailTitle(html);
  if (!rawTitle) throw new Error(`Mandarake 详情页无法识别标题：${itemCode}`);

  const statusHtml = extractStatusBlock(html);
  const shopMatch = /<p\b[^>]*class\s*=\s*["']__shop["'][^>]*>([\s\S]*?)<\/p>/i.exec(String(html ?? ""));
  const itemNumberMatch = /<p\b[^>]*class\s*=\s*["']__itemno["'][^>]*>([\s\S]*?)<\/p>/i.exec(String(html ?? ""));
  const stockMatch = /<strong\b[^>]*class\s*=\s*["'][^"']*\b__stock_state\b[^"']*["'][^>]*>([\s\S]*?)<\/strong>/i.exec(
    String(html ?? ""),
  );
  const adult =
    /<strong\b[^>]*>\s*R18\+\s*<\/strong>/i.test(statusHtml) ||
    /id\s*=\s*["']data-adult["'][^>]*value\s*=\s*["']true["']/i.test(String(html ?? ""));
  const images = extractImages(html, baseUrl);
  const categories = extractCategories(html, baseUrl);
  const tags = extractTags(statusHtml, baseUrl);
  const price = parseYen(metaContentByItemprop(html, "price"));

  return {
    source: info.id,
    externalId: itemCode,
    sourceUrl: detailUrlFor(itemCode, baseUrl),
    code: "",
    title: rawTitle,
    originalTitle: rawTitle,
    plot: "",
    // 站点不提供发售日/时长/演员，保持 null 与空数组，绝不推测。
    releaseDate: null,
    runtime: null,
    studio: "",
    label: "",
    series: "",
    director: "",
    rating: null,
    coverUrl: images.coverUrl,
    fanartUrl: images.sampleImages[0] || "",
    sampleImages: images.sampleImages,
    actors: [],
    tags,
    raw: {
      itemCode,
      adult,
      shop: shopMatch ? htmlToText(shopMatch[1]) : "",
      itemNumber: itemNumberMatch ? htmlToText(itemNumberMatch[1]) : "",
      stock: stockMatch ? htmlToText(stockMatch[1]) : "",
      price,
      priceTaxIncluded: null,
      soldOut: null,
      condition: extractCondition(html),
      categories,
      packageSize: extractPackageSize(html),
      rawTitle,
    },
  };
}

function mergeSummaryFields(detail, summary) {
  const summaryRaw = summary.raw && typeof summary.raw === "object" ? summary.raw : {};
  const detailRaw = detail.raw && typeof detail.raw === "object" ? detail.raw : {};
  const merged = { ...summaryRaw, ...detailRaw };
  if (merged.price === null || merged.price === undefined) merged.price = summaryRaw.price ?? null;
  if (merged.priceTaxIncluded === null || merged.priceTaxIncluded === undefined) {
    merged.priceTaxIncluded = summaryRaw.priceTaxIncluded ?? null;
  }
  if (merged.soldOut === null || merged.soldOut === undefined) merged.soldOut = summaryRaw.soldOut ?? null;
  if (!merged.shop) merged.shop = summaryRaw.shop || "";
  detail.raw = merged;
  if (!detail.coverUrl && summary.coverUrl) detail.coverUrl = summary.coverUrl;
}

function cloneWork(work) {
  return {
    ...work,
    sampleImages: [...work.sampleImages],
    actors: work.actors.map((actor) => ({ ...actor })),
    tags: [...work.tags],
    raw: work.raw && typeof work.raw === "object" ? { ...work.raw, categories: Array.isArray(work.raw.categories) ? [...work.raw.categories] : work.raw.categories } : work.raw,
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
  if (!Number.isFinite(delayMs) || delayMs < 0) throw new RangeError("Mandarake 的 delayMs 必须是非负数字");
  const timeoutMs = opts.timeoutMs === undefined ? DEFAULT_TIMEOUT_MS : Number(opts.timeoutMs);
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) throw new RangeError("Mandarake 的 timeoutMs 必须是正数");
  const fetchImpl = opts.fetchImpl === undefined ? globalThis.fetch : opts.fetchImpl;
  if (typeof fetchImpl !== "function") throw new TypeError("Mandarake 需要可用的 fetchImpl");
  const userAgent = opts.userAgent === undefined || opts.userAgent === null ? DEFAULT_USER_AGENT : String(opts.userAgent);
  const cache =
    opts.cache && typeof opts.cache.get === "function" && typeof opts.cache.set === "function" ? opts.cache : new Map();

  const cacheKey = (kind, id) => `mandarake:${baseUrl}:${kind}:${id}`;
  let queue = Promise.resolve();
  let lastFinishedAt = null;
  // service 每次检索都会新建 provider 实例；会话 cookie 存进共享 cache，避免每个文件都多打一次 www 首页。
  const cachedSession = cache.get(cacheKey("session", "cookie"));
  let sessionCookie = typeof cachedSession === "string" ? cachedSession : "";
  let primed = Boolean(sessionCookie);

  function absorbSessionCookie(response) {
    const headers = response && response.headers;
    let cookies = [];
    if (headers && typeof headers.getSetCookie === "function") cookies = headers.getSetCookie();
    else if (headers && typeof headers.get === "function") {
      const combined = headers.get("set-cookie");
      if (combined) cookies = [combined];
    }
    for (const rawCookie of Array.isArray(cookies) ? cookies : []) {
      const pair = String(rawCookie ?? "").split(";")[0];
      const equals = pair.indexOf("=");
      if (equals <= 0) continue;
      if (pair.slice(0, equals).trim() !== SESSION_COOKIE_NAME) continue;
      sessionCookie = `${SESSION_COOKIE_NAME}=${pair.slice(equals + 1).trim()}`;
    }
  }

  async function fetchOnce(url, cookie) {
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
          ...(cookie ? { Cookie: cookie } : {}),
        },
        redirect: "manual",
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!response || typeof response.text !== "function") {
        throw new Error("Mandarake 请求失败：响应无效");
      }
      const text = await response.text();
      return { response, text };
    } finally {
      lastFinishedAt = performance.now();
    }
  }

  function isRedirect(result) {
    const status = Number(result.response.status);
    const location =
      result.response.headers && typeof result.response.headers.get === "function"
        ? result.response.headers.get("location") || ""
        : "";
    return status >= 300 && status < 400 && Boolean(location);
  }

  async function primeSession() {
    const { response } = await fetchOnce(PRIME_URL, "");
    const status = Number(response.status);
    if (Number.isFinite(status) && (status < 200 || status >= 400)) {
      throw new Error(`Mandarake 会话页请求失败：HTTP ${status}`);
    }
    absorbSessionCookie(response);
    if (sessionCookie) cache.set(cacheKey("session", "cookie"), sessionCookie);
    primed = true;
  }

  async function performRequest(url) {
    if (!primed) await primeSession();
    let result = await fetchOnce(url, sessionCookie);
    // order 子域在没有 tr_mndrk_user 时 302 回 www 首页；重新取一次 cookie 后只重试一次。
    if (isRedirect(result)) {
      primed = false;
      sessionCookie = "";
      if (typeof cache.delete === "function") cache.delete(cacheKey("session", "cookie"));
      await primeSession();
      result = await fetchOnce(url, sessionCookie);
    }
    const { response, text } = result;
    const status = Number(response.status);
    if (isRedirect(result)) {
      const location = response.headers && typeof response.headers.get === "function" ? response.headers.get("location") : "";
      const error = new Error(`Mandarake 请求被重定向：HTTP ${status}${location ? ` → ${location}` : ""}`);
      error.status = status;
      throw error;
    }
    if (response.ok === false || (Number.isFinite(status) && (status < 200 || status >= 300))) {
      const detail = response.statusText ? ` ${response.statusText}` : "";
      const error = new Error(`Mandarake 请求失败：HTTP ${status}${detail}`);
      error.status = status;
      throw error;
    }
    return text;
  }

  function request(url) {
    const run = queue.then(() => performRequest(url));
    // 队列只负责串行与间隔，错误仍由调用方的 Promise 处理。
    queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  async function fetchDetail(ref) {
    const itemCode = parseProductRef(ref, baseUrl);
    const key = cacheKey("detail", itemCode);
    const cached = cache.get(key);
    if (cached) return cloneWork(cached);
    const html = await request(detailUrlFor(itemCode, baseUrl));
    const work = parseDetailHtml(html, itemCode, baseUrl);
    cache.set(key, work);
    return cloneWork(work);
  }

  async function search(query, searchOptions = {}) {
    const keyword = query === undefined || query === null ? "" : String(query).trim();
    const max = Math.min(
      normalizeLimit(searchOptions && searchOptions.limit !== undefined ? searchOptions.limit : 8),
      MAX_RESULTS,
    );
    if (!keyword || max === 0) return [];

    const key = cacheKey("list", keyword);
    let summaries = cache.get(key);
    if (!Array.isArray(summaries)) {
      const html = await request(listUrlFor(keyword, baseUrl));
      summaries = extractListItems(html, baseUrl);
      cache.set(key, summaries);
    }

    const top = rankWorks(summaries, keyword).slice(0, max);
    const works = [];
    for (const summary of top) {
      try {
        // 列表只给标题/店铺/价格；补详情拿商品状态、分类与样例图，失败时保留列表线索。
        const detail = await fetchDetail(summary.externalId);
        mergeSummaryFields(detail, summary);
        works.push(detail);
      } catch (error) {
        const fallback = cloneWork(summary);
        fallback.raw.detailError = String(error && error.message ? error.message : error);
        works.push(fallback);
      }
    }
    return works;
  }

  return { info, supportsUrl, search, fetchDetail };
}
