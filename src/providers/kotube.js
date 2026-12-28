// KO TUBE（www.ko-tube.com，ケーオーチューブ）公开配信页适配器。仅使用 Node 内置能力。
//
// 实测（2026-12，真实快照见 tests/fixtures/kotube）：
// - 入口 https://www.ko-tube.com/ 为 18 岁确认页；GET /top 是公开首页并下发会话 cookie
//   KO_TUBE_PC。搜索与详情均携带该 cookie。
// - 关键词搜索：GET /search/index?kw=<关键词>&sk=0 → 302 /search/result/keep:1。
//   必须逐跳吸收 Set-Cookie 并用同一 cookie 跟随，结果页才保留检索条件；不带 cookie 只能
//   拿到通用列表。搜索条件保存在会话里，所以先 /top 取 cookie，再走 index → result。
// - 结果页 #Contents 内 ul.title_list > li > a（/product/index/<id> 或 /package/index/<id>）：
//   h4 标题、.photo img 封面、ol.price_single / price_pack 价格；每页 60 条，单品与套餐混排。
// - 站内关键词只索引标题（KG532、KT-95964 均 0 件），没有品番检索。KT 品番是 GVDB 对单品
//   的记法（KT-96091 ↔ /product/index/96091），可由单品 ID 直接定位详情；套餐品番只能从
//   详情页的 ko-video.com 购买链接（product_code=KG532_DVD）提取，不能由品番直接定位套餐。
// - 单品详情：h3 标题、.intro_text 简介、.add_info .date、movie_data（作品番号/メーカー/
//   レーベル/収録DVD/DVD発売/プレイ/モデル）、file_data（再生時間）、#model_list 演员、
//   .slides 剧照、.btn_dvd → ko-video.com product_code。
// - 套餐详情：.pack_data（封面/日期）、movie_data（DVD発売）、.btn_dvd 里的 KO VIDEO 品番、
//   #include_title 收录单品（/product/index2/<id>）。套餐页通常没有演员/标签/时长，保持空值；
//   登录后才可见的样例视频不抓取，也不处理会员登录或验证码。

export const info = Object.freeze({
  id: "kotube",
  name: "KO TUBE",
  homepage: "https://www.ko-tube.com/",
  description:
    "KO TUBE（ケーオーチューブ）官方配信站：按标题关键词搜索，或按 KT-品番/单品 ID、作品 URL 导入详情；解析标题、品番、厂牌、标签、演员、时长、发行日、简介、封面与剧照。搜索需先取得 /top 的会话 cookie 并跟随 /search/index 的 302 跳转。",
  mode: "按需查询",
  kind: "official",
  hosts: Object.freeze(["www.ko-tube.com", "ko-tube.com"]),
  codePrefixes: Object.freeze(["KT"]),
  titleKeywords: Object.freeze([
    "KO TUBE",
    "KO-TUBE",
    "ケーオーチューブ",
    "TUBEオリジナル",
    "Secret Film",
    "生撮り",
    "美尻犯",
  ]),
});

const DEFAULT_BASE_URL = "https://www.ko-tube.com";
const DEFAULT_DELAY_MS = 900;
const DEFAULT_TIMEOUT_MS = 30000;
const DEFAULT_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const ALLOWED_HOSTS = new Set(info.hosts);
const KO_VIDEO_HOSTS = new Set(["ko-video.com", "www.ko-video.com"]);
const SALES_SUFFIX_RE = /[_-](?:DVD|BLU-?RAY|BD|DL|DOWNLOAD|WEB)$/i;
const KT_CODE_RE = /^KT[-_]?(\d{1,8})$/;
const MAX_RESULTS = 60; // 结果页每页 60 条（实测 60/90/120 可切换，默认 60）；只解析第一页。
const MAX_REDIRECTS = 5;
const SESSION_TOP_PATH = "/top";
const SEARCH_INDEX_PATH = "/search/index";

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
  divide: "÷",
  yen: "¥",
  bull: "•",
  deg: "°",
  ensp: " ",
  emsp: " ",
  thinsp: " ",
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

function stripInvisible(value) {
  return String(value ?? "").replace(/[\u200b-\u200d\ufeff]/g, "");
}

function collapseWhitespace(value) {
  return stripInvisible(String(value ?? "").replace(/\u00a0/g, " ")).replace(/\s+/g, " ").trim();
}

function htmlToText(fragment) {
  const cleaned = String(fragment ?? "")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|noscript|template|svg)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, " ")
    .replace(/<br\b[^>]*>/gi, " ");
  return collapseWhitespace(decodeEntities(cleaned.replace(/<[^>]*>/g, " ")));
}

// 保留 <br> 的语义换行；只用于简介这种需要多行的字段。
function htmlToMultilineText(fragment) {
  let text = String(fragment ?? "")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|noscript|template|svg)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, " ")
    // HTML 源码里的排版换行不是语义换行；语义换行只来自 <br>。
    .replace(/\r\n?|\n/g, " ")
    .replace(/<br\b[^>]*>/gi, "\n")
    .replace(/<\/(?:p|div|li|h[1-6])\s*>/gi, "\n")
    .replace(/<[^>]*>/g, " ");
  text = stripInvisible(decodeEntities(text).replace(/\u00a0/g, " "));
  const lines = text.split("\n").map((line) => line.replace(/[ \t\f\v]+/g, " ").trim());
  while (lines.length && !lines[0]) lines.shift();
  while (lines.length && !lines[lines.length - 1]) lines.pop();
  return lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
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
    anchors.push({
      attrs: match[1],
      html: match[2],
      href: getAttribute(match[1], "href"),
      text: htmlToText(match[2]),
    });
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

function firstImageSrc(fragment, baseUrl, { skipIcons = false } = {}) {
  const pattern = /<img\b([^>]*)>/gi;
  let match;
  while ((match = pattern.exec(String(fragment ?? ""))) !== null) {
    const attrs = match[1];
    let src = getAttribute(attrs, "src");
    if (!src || /^data:/i.test(src)) src = getAttribute(attrs, "data-src") || getAttribute(attrs, "data-original");
    if (skipIcons && /\/images\/title\//i.test(src)) continue;
    const resolved = resolveHttpUrl(src, baseUrl);
    if (resolved) return resolved;
  }
  return "";
}

// ---------- 品番与 URL ----------

export function normalizeCode(value) {
  let code = stripInvisible(String(value ?? "").normalize("NFKC")).trim();
  code = code.replace(/^[\[【「『(（]+|[\]】」』)）]+$/g, "");
  while (SALES_SUFFIX_RE.test(code)) code = code.replace(SALES_SUFFIX_RE, "");
  code = code.replace(/[\s\u3000]+/g, "").replace(/[‐‑‒–—―−ー]/g, "-");
  const kt = KT_CODE_RE.exec(code.toUpperCase());
  if (kt) return `KT-${kt[1]}`;
  return code.toUpperCase();
}

function normalizeBaseUrl(value) {
  const raw =
    value === undefined || value === null || String(value).trim() === "" ? DEFAULT_BASE_URL : String(value).trim();
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("KO TUBE 的 baseUrl 不是有效 URL");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("KO TUBE 的 baseUrl 仅支持 http/https");
  }
  url.hash = "";
  url.search = "";
  return url.href.replace(/\/+$/, "");
}

function productUrlFor(productId, baseUrl) {
  return new URL(`/product/index/${productId}`, baseUrl).href;
}

function packageUrlFor(packageId, baseUrl) {
  return new URL(`/package/index/${packageId}`, baseUrl).href;
}

function extraPackageUrlFor(packageId, baseUrl) {
  return new URL(`/extra/package/${packageId}`, baseUrl).href;
}

function extraProductUrlFor(packageId, productId, baseUrl) {
  return new URL(`/extra/product/${packageId}/${productId}`, baseUrl).href;
}

function searchIndexUrlFor(keyword, baseUrl) {
  const url = new URL(SEARCH_INDEX_PATH, baseUrl);
  url.searchParams.set("kw", keyword);
  url.searchParams.set("sk", "0");
  return url.href;
}

function isValidId(value) {
  return typeof value === "string" && /^\d{1,8}$/.test(value);
}

/**
 * 解析 fetchDetail 的引用：作品 URL、KT 品番、纯数字单品 ID、package:<id>、已见过的
 * KO VIDEO 套餐品番（由调用方通过 lookupPackageId 查缓存）。
 */
function parseDetailRef(ref, baseUrl, lookupPackageId) {
  let value = ref;
  if (value && typeof value === "object") {
    value = value.sourceUrl || value.url || value.externalId || "";
  }
  if (typeof value !== "string") throw new TypeError("KO TUBE 需要作品 URL 或品番字符串");
  const trimmed = stripInvisible(String(value).normalize("NFKC")).trim();
  if (!trimmed) throw new Error("KO TUBE 需要作品 URL 或品番");

  // package:<id> / pkg-<id> 是适配器内部引用，必须先于 URL 协议识别处理（否则会被当成 scheme）。
  const packageRef = /^(?:package|pkg)[:\-_]?(\d{1,8})$/i.exec(trimmed);
  if (packageRef) return { kind: "package", id: packageRef[1], url: packageUrlFor(packageRef[1], baseUrl) };

  const looksLikeUrl = /^[a-z][a-z0-9+.-]*:/i.test(trimmed) || trimmed.startsWith("/");
  if (looksLikeUrl) {
    const url = safeUrl(trimmed, baseUrl);
    if (!url) throw new Error(`无效的 KO TUBE 作品 URL：${trimmed}`);
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      throw new Error("仅支持 http/https 的 KO TUBE 作品 URL");
    }
    if (!supportsUrl(url.href)) throw new Error("仅支持 www.ko-tube.com / ko-tube.com 域名的 KO TUBE 作品页");
    const pathname = url.pathname.replace(/\/+$/, "");
    let match = /^\/product\/index\/(\d{1,8})$/i.exec(pathname);
    if (match) return { kind: "product", id: match[1], url: productUrlFor(match[1], baseUrl) };
    // 套餐收录列表里单品链接写作 /product/index2/<id>/，与单品详情同一页型。
    match = /^\/product\/index2\/(\d{1,8})$/i.exec(pathname);
    if (match) return { kind: "product", id: match[1], url: productUrlFor(match[1], baseUrl) };
    match = /^\/package\/index\/(\d{1,8})$/i.exec(pathname);
    if (match) return { kind: "package", id: match[1], url: packageUrlFor(match[1], baseUrl) };
    match = /^\/extra\/package\/(\d{1,8})$/i.exec(pathname);
    if (match) return { kind: "extraPackage", id: match[1], url: extraPackageUrlFor(match[1], baseUrl) };
    match = /^\/extra\/product\/(\d{1,8})\/(\d{1,8})$/i.exec(pathname);
    if (match) {
      return {
        kind: "extraProduct",
        id: match[2],
        packageId: match[1],
        url: extraProductUrlFor(match[1], match[2], baseUrl),
      };
    }
    throw new Error(
      "仅支持 /product/index/<id>、/product/index2/<id>、/package/index/<id>、/extra/package/<id> 或 /extra/product/<packageId>/<productId> 形式的 KO TUBE 作品 URL",
    );
  }

  const normalized = normalizeCode(trimmed);
  const kt = KT_CODE_RE.exec(normalized);
  if (kt) return { kind: "product", id: kt[1], url: productUrlFor(kt[1], baseUrl) };
  if (isValidId(normalized)) return { kind: "product", id: normalized, url: productUrlFor(normalized, baseUrl) };

  const packageId = typeof lookupPackageId === "function" ? String(lookupPackageId(normalized) ?? "") : "";
  if (packageId) return { kind: "package", id: packageId, url: packageUrlFor(packageId, baseUrl) };

  throw new Error(
    `无效的 KO TUBE 作品引用：${trimmed}（可用 KT-品番、/product/index/<id>、/package/index/<id>、package:<id>，或先取过详情的 KO VIDEO 套餐品番）`,
  );
}

// 只有“明确是品番”的查询才直取详情：KT-品番 / 纯数字单品 ID。
function productIdFromQuery(query) {
  const raw = stripInvisible(String(query ?? "").normalize("NFKC")).trim().replace(/^[\[【「『(（]+|[\]】」』)）]+$/g, "");
  if (!raw) return null;
  const normalized = normalizeCode(raw);
  const kt = KT_CODE_RE.exec(normalized);
  if (kt) return { kind: "kt", id: kt[1] };
  if (isValidId(normalized)) return { kind: "numeric", id: normalized };
  return null;
}

// ---------- 解析工具 ----------

function sliceContents(html) {
  const start = /<div\b[^>]*id\s*=\s*["']Contents["'][^>]*>/i.exec(String(html ?? ""));
  if (!start) return "";
  const rest = String(html ?? "").slice(start.index);
  const end = /<div\b[^>]*id\s*=\s*["']Right["'][^>]*>/i.exec(rest);
  return end ? rest.slice(0, end.index) : rest;
}

function parseDateParts(year, month, day) {
  const y = Number(year);
  const m = Number(month);
  const d = Number(day);
  if (!Number.isFinite(y) || m < 1 || m > 12 || d < 1 || d > 31) return null;
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return null;
  return `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

function parseFullDateText(text) {
  const value = String(text ?? "").normalize("NFKC");
  const match = /(\d{4})\s*[年/.\-]\s*(\d{1,2})\s*[月/.\-]\s*(\d{1,2})\s*日?/.exec(value);
  return match ? parseDateParts(match[1], match[2], match[3]) : null;
}

function parseYearMonthText(text) {
  const value = String(text ?? "").normalize("NFKC");
  const match = /(\d{4})\s*[年/.\-]\s*(\d{1,2})\s*月?/.exec(value);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  if (!Number.isFinite(year) || month < 1 || month > 12) return null;
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}`;
}

function parseReleaseText(text) {
  return parseFullDateText(text) || parseYearMonthText(text);
}

// 详情页顶部 .date（单品在 .add_info，套餐在 .pack_data）。取第一个完整日期。
function extractPageDate(region) {
  const pattern = /<(div|p|span)\b[^>]*class\s*=\s*["'][^"']*\bdate\b[^"']*["'][^>]*>([\s\S]*?)<\/\1>/gi;
  let match;
  while ((match = pattern.exec(region)) !== null) {
    const date = parseFullDateText(htmlToText(match[2]));
    if (date) return date;
  }
  return null;
}

function extractDetailTitle(region) {
  const match = /<h3\b[^>]*>([\s\S]*?)<\/h3>/i.exec(region);
  return match ? htmlToText(match[1]) : "";
}

// 主价格区：找到第一个 ol.price（单品 .single_price / 套餐 .pack_price），按会员档取现价。
function priceFromListItems(blockHtml) {
  const price = {};
  for (const [key, cls] of [
    ["gold", "gold"],
    ["regular", "reg"],
  ]) {
    const li = new RegExp(
      `<li\\b[^>]*class\\s*=\\s*["'][^"']*\\b${cls}\\b[^"']*["'][^>]*>([\\s\\S]*?)<\\/li>`,
      "i",
    ).exec(blockHtml);
    if (!li) continue;
    let content = li[1].replace(
      /<span\b[^>]*class\s*=\s*["'][^"']*\bthrough\b[^"']*["'][^>]*>[\s\S]*?<\/span>/gi,
      " ",
    );
    const strong = /<strong\b[^>]*>([\s\S]*?)<\/strong>/i.exec(content);
    if (strong) content = strong[1];
    const text = htmlToText(content)
      .replace(/\s*pt\s*$/i, "")
      .replace(/[\s\u00a0]+/g, "");
    if (text) price[key] = text;
  }
  return Object.keys(price).length ? price : null;
}

function extractDetailPrice(region) {
  // 限定在单品 .single_price / 套餐 .pack_price 内取第一个 ol.price，
  // 避免单品页顶部没有价格时误取 .to_packbox 里的套餐价格。
  const scoped = /<[a-z]+\b[^>]*class\s*=\s*["'][^"']*\b(?:single_price|pack_price)\b[^"']*["'][^>]*>([\s\S]*?)<\/ol>/i.exec(
    region,
  );
  const fallback = /<ol\b[^>]*class\s*=\s*["'][^"']*\bprice\b[^"']*["'][^>]*>([\s\S]*?)<\/ol>/i.exec(region);
  const block = scoped ? scoped[1] : fallback ? fallback[1] : "";
  return block ? priceFromListItems(block) : null;
}

function parseMovieData(region) {
  const fields = new Map();
  const table = /<table\b[^>]*class\s*=\s*["'][^"']*\bmovie_data\b[^"']*["'][^>]*>([\s\S]*?)<\/table>/i.exec(region);
  if (!table) return fields;
  const rows = /<tr\b[^>]*>\s*<th\b[^>]*>([\s\S]*?)<\/th>\s*<td\b[^>]*>([\s\S]*?)<\/td>\s*<\/tr>/gi;
  let match;
  while ((match = rows.exec(table[1])) !== null) {
    const key = htmlToText(match[1]).replace(/[\s\u3000]+/g, "");
    if (key) fields.set(key, match[2]);
  }
  return fields;
}

function fieldText(fields, key) {
  const html = fields.get(key);
  return html ? htmlToText(html) : "";
}

function fieldAnchorTexts(fields, key) {
  const html = fields.get(key);
  if (!html) return [];
  const out = [];
  for (const anchor of extractAnchors(html)) pushUnique(out, anchor.text);
  return out;
}

function fieldFirstAnchorOrText(fields, key) {
  const html = fields.get(key);
  if (!html) return "";
  const anchor = extractAnchors(html).find((item) => item.text);
  return anchor ? anchor.text : htmlToText(html);
}

function extractActors(region) {
  const start = /<div\b[^>]*id\s*=\s*["']model_list["'][^>]*>/i.exec(region);
  if (!start) return [];
  const after = region.slice(start.index);
  const end =
    /<!--\s*#?model_list end\s*-->/i.exec(after) ||
    /<div\b[^>]*id\s*=\s*["']related["'][^>]*>/i.exec(after) ||
    /<!--\s*この作品を視聴した人は/i.exec(after);
  const block = end ? after.slice(0, end.index) : after;
  const names = [];
  const heading = /<h6\b[^>]*>([\s\S]*?)<\/h6>/gi;
  let match;
  while ((match = heading.exec(block)) !== null) pushUnique(names, htmlToText(match[1]));
  return names;
}

function extractRuntime(region) {
  // 单品页把“旧プレイヤー”的 file_data 表整段注释掉（含 12時間以内 等字样），必须先剔除注释。
  const visible = String(region ?? "").replace(/<!--[\s\S]*?-->/g, " ");
  const table = /<table\b[^>]*class\s*=\s*["'][^"']*\bfile_data\b[^"']*["'][^>]*>([\s\S]*?)<\/table>/i.exec(visible);
  if (!table) return null;
  const text = htmlToText(table[1]).normalize("NFKC");
  let minutes = 0;
  const hours = /(\d{1,3})\s*時間\s*(?:(\d{1,3})\s*分)?/.exec(text);
  if (hours) {
    minutes = Number(hours[1]) * 60 + Number(hours[2] || 0);
  } else {
    const mm = /(\d{1,4})\s*分(?:\s*(\d{1,2})\s*秒)?/.exec(text);
    if (mm) minutes = Number(mm[1]) + (mm[2] ? Number(mm[2]) / 60 : 0);
    else {
      const ss = /(\d{1,3})\s*秒/.exec(text);
      if (ss) minutes = Number(ss[1]) / 60;
    }
  }
  if (!(minutes > 0)) return null;
  return Math.floor(minutes) || 1;
}

function extractProductImages(region, baseUrl) {
  const urls = [];
  const slides = /<ul\b[^>]*class\s*=\s*["'][^"']*\bslides\b[^"']*["'][^>]*>([\s\S]*?)<\/ul>/i.exec(region);
  if (!slides) return urls;
  const pattern = /<img\b([^>]*)>/gi;
  let match;
  while ((match = pattern.exec(slides[1])) !== null) {
    const src = getAttribute(match[1], "src") || getAttribute(match[1], "data-src");
    const resolved = resolveHttpUrl(src, baseUrl);
    if (resolved && !urls.includes(resolved)) urls.push(resolved);
  }
  return urls;
}

function extractPackageCover(region, baseUrl) {
  const holder = /<div\b[^>]*class\s*=\s*["'][^"']*\bpack_photo\b[^"']*["'][^>]*>([\s\S]*?)<\/div>/i.exec(region);
  return holder ? firstImageSrc(holder[1], baseUrl) : "";
}

function extractProductPlot(region) {
  const intro = /<div\b[^>]*class\s*=\s*["'][^"']*\bintro_text\b[^"']*["'][^>]*>([\s\S]*?)<\/div>/i.exec(region);
  if (intro) {
    const text = htmlToMultilineText(intro[1]);
    if (text) return text;
  }
  return extractPackagePlot(region);
}

// 套餐简介：.sample_box 结束注释之后的第一个 <p>（登录提示在 sample_box 内部，不会误取）。
function extractPackagePlot(region) {
  const sampleStart = /<div\b[^>]*class\s*=\s*["'][^"']*\bsample_box\b/i.exec(region);
  if (!sampleStart) return "";
  const tail = region.slice(sampleStart.index);
  const end = /<!--\s*\/?\.?sample_box end\s*-->/i.exec(tail);
  if (!end) return "";
  const after = tail.slice(end.index + end[0].length);
  const paragraph = /<p\b[^>]*>([\s\S]*?)<\/p>/i.exec(after);
  return paragraph ? htmlToMultilineText(paragraph[1]) : "";
}

function extractIncludedScenes(region, baseUrl) {
  const start = /<div\b[^>]*id\s*=\s*["']include_title["'][^>]*>/i.exec(region);
  if (!start) return [];
  const after = region.slice(start.index);
  const end = /<!--\s*\/?#include_title\s*-->/i.exec(after);
  const block = end ? after.slice(0, end.index) : after;
  const scenes = [];
  const seen = new Set();
  const items = /<li\b[^>]*>([\s\S]*?)<\/li>/gi;
  let match;
  while ((match = items.exec(block)) !== null) {
    const item = match[1];
    const standardLink = /<a\b[^>]*href\s*=\s*["']([^"']*\/product\/index2\/(\d{1,8})\/?[^"']*)["'][^>]*>/i.exec(item);
    const extraLink = standardLink
      ? null
      : /<a\b[^>]*href\s*=\s*["']([^"']*\/extra\/product\/(\d{1,8})\/(\d{1,8})\/?[^"']*)["'][^>]*>/i.exec(item);
    if (!standardLink && !extraLink) continue;
    const productId = standardLink ? standardLink[2] : extraLink[3];
    if (seen.has(productId)) continue;
    seen.add(productId);
    const heading = /<h5\b[^>]*>([\s\S]*?)<\/h5>/i.exec(item);
    const paragraph = /<p\b[^>]*>([\s\S]*?)<\/p>/i.exec(item);
    const image = firstImageSrc(item, baseUrl);
    scenes.push({
      productId,
      title: heading ? htmlToText(heading[1]) : "",
      summary: paragraph ? htmlToMultilineText(paragraph[1]) : "",
      image,
      sourceUrl: standardLink ? productUrlFor(productId, baseUrl) : extraProductUrlFor(extraLink[2], extraLink[3], baseUrl),
    });
  }
  return scenes;
}

function extractToProductPackage(region, baseUrl) {
  const start = /<div\b[^>]*class\s*=\s*["'][^"']*\bto_packbox\b/i.exec(region);
  if (!start) return { packageId: "", packageTitle: "" };
  const tail = region.slice(start.index);
  const end = /<a\b[^>]*class\s*=\s*["'][^"']*\bbtn_dvd\b/i.exec(tail);
  const block = end ? tail.slice(0, end.index) : tail;
  const heading = /<h5\b[^>]*>([\s\S]*?)<\/h5>/i.exec(block);
  for (const anchor of extractAnchors(block)) {
    const url = safeUrl(anchor.href, baseUrl);
    if (!url) continue;
    const id = /^\/package\/index\/(\d{1,8})$/i.exec(url.pathname.replace(/\/+$/, ""));
    if (id) return { packageId: id[1], packageTitle: heading ? htmlToText(heading[1]) : "" };
  }
  return { packageId: "", packageTitle: "" };
}

function extractDvdInfo(region, baseUrl) {
  for (const anchor of extractAnchors(region)) {
    const url = safeUrl(anchor.href, baseUrl);
    if (!url) continue;
    if (!KO_VIDEO_HOSTS.has(url.hostname.toLowerCase())) continue;
    if (!/\/products\/detail\.php$/i.test(url.pathname.replace(/\/+$/, ""))) continue;
    const raw = String(url.searchParams.get("product_code") ?? "").trim();
    if (!raw) continue;
    return { dvdCode: raw, koVideoCode: normalizeCode(raw), dvdUrl: url.href };
  }
  return { dvdCode: "", koVideoCode: "", dvdUrl: "" };
}

function isNotFoundHtml(html) {
  return /指定された(?:商品|作品|ページ)は(?:存在しません|見つかりません)|商品は存在しません|ページが見つかりません|お探しのページは見つかりません/i.test(
    String(html ?? ""),
  );
}

// ---------- 结果页解析 ----------

function sliceSearchContents(html) {
  const start = /<div\b[^>]*id\s*=\s*["']Contents["'][^>]*>/i.exec(String(html ?? ""));
  if (!start) return String(html ?? "");
  const rest = String(html ?? "").slice(start.index);
  const end = /<div\b[^>]*id\s*=\s*["']Right["'][^>]*>/i.exec(rest);
  return end ? rest.slice(0, end.index) : rest;
}

function isSearchResultPage(html) {
  return /検索結果\s*<strong>|class\s*=\s*["'][^"']*\bmess_zero\b/i.test(String(html ?? ""));
}

function parseSearchItem(anchor, baseUrl) {
  const url = safeUrl(anchor.href, baseUrl);
  if (!url) return null;
  const pathname = url.pathname.replace(/\/+$/, "");
  const product = /^\/product\/index2?\/(\d{1,8})$/i.exec(pathname);
  const pkg = /^\/package\/index\/(\d{1,8})$/i.exec(pathname);
  if (!product && !pkg) return null;

  const inner = anchor.html;
  const heading = /<h4\b[^>]*>([\s\S]*?)<\/h4>/i.exec(inner);
  let title = heading ? htmlToText(heading[1]) : "";
  if (!title) title = collapseWhitespace(getAttribute((/<img\b([^>]*)>/i.exec(inner) || [])[1] || "", "alt"));
  if (!title) return null;

  const itemType = product ? "product" : "package";
  const itemId = product ? product[1] : pkg[1];
  const code = itemType === "product" ? `KT-${itemId}` : "";
  const priceBlock = /<ol\b[^>]*class\s*=\s*["'][^"']*\bprice_(?:single|pack)\b[^"']*["'][^>]*>([\s\S]*?)<\/ol>/i.exec(
    inner,
  );
  const listPrice = priceBlock ? priceFromListItems(priceBlock[1]) : null;
  return {
    source: info.id,
    externalId: itemType === "product" ? code : `package:${itemId}`,
    sourceUrl: itemType === "product" ? productUrlFor(itemId, baseUrl) : packageUrlFor(itemId, baseUrl),
    code,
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
    coverUrl: firstImageSrc(inner, baseUrl),
    fanartUrl: "",
    sampleImages: [],
    actors: [],
    tags: [],
    raw: { itemType, itemId, rawTitle: title, listPrice },
  };
}

function extractSearchResults(html, baseUrl) {
  const region = sliceSearchContents(html);
  const works = [];
  const seen = new Set();
  const lists = /<ul\b[^>]*class\s*=\s*["'][^"']*\btitle_list\b[^"']*["'][^>]*>([\s\S]*?)<\/ul>/gi;
  let list;
  while ((list = lists.exec(region)) !== null) {
    // 卡片是 ul.title_list > li > a，但价格区又含 <ol><li>；按卡片 <a> 解析，避免被嵌套 </li> 截断。
    for (const anchor of extractAnchors(list[1])) {
      const work = parseSearchItem(anchor, baseUrl);
      if (!work) continue;
      const key = `${work.raw.itemType}:${work.raw.itemId}`;
      if (seen.has(key)) continue;
      seen.add(key);
      works.push(work);
    }
  }
  return works;
}

// ---------- 详情页解析 ----------

function parseDetailHtml(html, target, baseUrl) {
  const region = sliceContents(html);
  const isPackage = target.kind === "package" || target.kind === "extraPackage";
  const isExtra = target.kind === "extraPackage" || target.kind === "extraProduct";
  const label =
    target.kind === "package"
      ? `package:${target.id}`
      : target.kind === "extraPackage"
        ? `extraPackage:${target.id}`
        : target.kind === "extraProduct"
          ? `extraProduct:${target.packageId}/${target.id}`
          : `KT-${target.id}`;
  if (!region) throw parseError(`KO TUBE 详情页无法识别：${label}`);
  const rawTitle = extractDetailTitle(region);
  if (!rawTitle) {
    if (isNotFoundHtml(html)) throw notFoundError(label);
    throw parseError(`KO TUBE 详情页无法识别标题：${label}`);
  }
  if (rawTitle === "エラー" || isNotFoundHtml(region)) throw notFoundError(label);

  const fields = parseMovieData(region);
  const dvd = extractDvdInfo(region, baseUrl);
  const pageDate = extractPageDate(region);
  const dvdRelease = parseReleaseText(fieldText(fields, "DVD発売"));
  // 契约的 releaseDate 只接受 YYYY-MM-DD；站点顶部的 .date 是完整日期。
  // 只有年月的 DVD 発売 放进 raw.dvdRelease，不污染 releaseDate。
  const releaseDate = pageDate || null;

  const actors = extractActors(region);
  const playTags = fieldAnchorTexts(fields, "プレイ");
  const modelTypes = fieldAnchorTexts(fields, "モデル");
  const tags = [];
  for (const tag of playTags) pushUnique(tags, tag);
  for (const tag of modelTypes) pushUnique(tags, tag);

  const scenes = isPackage ? extractIncludedScenes(region, baseUrl) : [];
  const images = isPackage ? [] : extractProductImages(region, baseUrl);
  const coverUrl = isPackage ? extractPackageCover(region, baseUrl) : images[0] || "";
  let sampleImages;
  if (isPackage) {
    sampleImages = [];
    for (const scene of scenes) if (scene.image) pushUnique(sampleImages, scene.image);
  } else {
    sampleImages = images.slice(1);
  }
  if (coverUrl) {
    const filtered = sampleImages.filter((url) => url !== coverUrl);
    if (filtered.length !== sampleImages.length) sampleImages = filtered;
  }

  const productPackage = isPackage ? { packageId: "", packageTitle: "" } : extractToProductPackage(region, baseUrl);
  const title = cleanTitle(rawTitle);
  if (!title) throw parseError(`KO TUBE 作品标题为空：${label}`);
  const code = isPackage ? dvd.koVideoCode : `KT-${target.id}`;

  const work = {
    source: info.id,
    externalId:
      target.kind === "extraPackage"
        ? `extra_package:${target.id}`
        : target.kind === "extraProduct"
          ? `extra_product:${target.packageId}:${target.id}`
          : isPackage
            ? `package:${target.id}`
            : code,
    sourceUrl: isExtra ? target.url : isPackage ? packageUrlFor(target.id, baseUrl) : productUrlFor(target.id, baseUrl),
    code,
    title,
    originalTitle: title,
    plot: isPackage ? extractPackagePlot(region) : extractProductPlot(region),
    releaseDate,
    runtime: isPackage ? null : extractRuntime(region),
    studio: fieldFirstAnchorOrText(fields, "メーカー"),
    label: fieldFirstAnchorOrText(fields, "レーベル"),
    series: fieldFirstAnchorOrText(fields, "シリーズ"),
    director: fieldFirstAnchorOrText(fields, "監督"),
    rating: null,
    coverUrl,
    fanartUrl: sampleImages[0] || "",
    sampleImages,
    actors: actors.map((name) => ({ name })),
    tags,
    raw: {
      itemType: target.kind,
      itemId: target.id,
      rawTitle,
      workNumber: fieldText(fields, "作品番号"),
      dvdRelease,
      pageDate,
      dvdCode: dvd.dvdCode,
      koVideoCode: dvd.koVideoCode,
      dvdUrl: dvd.dvdUrl,
      price: extractDetailPrice(region),
      packageId: productPackage.packageId,
      packageTitle: productPackage.packageTitle,
      dvdTitle: fieldText(fields, "収録DVD"),
      playTags,
      modelTypes,
      scenes,
    },
  };
  return work;
}

function cleanTitle(rawTitle) {
  // 站内标题就是作品名；仅去掉因 HTML 排版产生的多余空白，不改写促销文案。
  return collapseWhitespace(String(rawTitle ?? "").replace(/^[■●◆]\s*/, ""));
}

function notFoundError(id) {
  const error = new Error(`KO TUBE 未找到作品：${id}`);
  error.code = "KOTUBE_NOT_FOUND";
  return error;
}

function parseError(message) {
  const error = new Error(message);
  error.code = "KOTUBE_PARSE";
  return error;
}

function isMissingError(error) {
  return Boolean(
    error &&
      (error.code === "KOTUBE_NOT_FOUND" ||
        error.code === "KOTUBE_PARSE" ||
        error.status === 404 ||
        /未找到作品|无法识别标题|无法识别/.test(String(error.message || ""))),
  );
}

// ---------- 排序：站内搜索结果已按站点相关度排序（公开順），保持原顺序，不自行重排。 ----------

function cloneWork(work) {
  return structuredClone(work);
}

function normalizeLimit(value) {
  if (value === undefined) return 8;
  const number = Number(value);
  if (Number.isNaN(number) || number <= 0) return 0;
  if (!Number.isFinite(number)) return MAX_RESULTS;
  return Math.min(MAX_RESULTS, Math.floor(number));
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function httpError(status, statusText) {
  const error = new Error(`KO TUBE 请求失败：HTTP ${status}${statusText ? ` ${statusText}` : ""}`);
  error.status = status;
  return error;
}

// ---------- 公开接口 ----------

export function supportsUrl(url) {
  if (typeof url !== "string" && !(url instanceof URL)) return false;
  const parsed = safeUrl(String(url).trim(), undefined);
  if (!parsed || (parsed.protocol !== "http:" && parsed.protocol !== "https:")) return false;
  if (parsed.username || parsed.password) return false;
  return ALLOWED_HOSTS.has(parsed.hostname.toLowerCase());
}

export function createProvider(options = {}) {
  const opts = options && typeof options === "object" ? options : {};
  const baseUrl = normalizeBaseUrl(opts.baseUrl);
  const delayMs = opts.delayMs === undefined ? DEFAULT_DELAY_MS : Number(opts.delayMs);
  if (!Number.isFinite(delayMs) || delayMs < 0) throw new RangeError("KO TUBE 的 delayMs 必须是非负数字");
  const timeoutMs = opts.timeoutMs === undefined ? DEFAULT_TIMEOUT_MS : Number(opts.timeoutMs);
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) throw new RangeError("KO TUBE 的 timeoutMs 必须是正数");
  const fetchImpl = opts.fetchImpl === undefined ? globalThis.fetch : opts.fetchImpl;
  if (typeof fetchImpl !== "function") throw new TypeError("KO TUBE 需要可用的 fetchImpl");
  const userAgent = opts.userAgent === undefined || opts.userAgent === null ? DEFAULT_USER_AGENT : String(opts.userAgent);
  const cache =
    opts.cache && typeof opts.cache.get === "function" && typeof opts.cache.set === "function" ? opts.cache : new Map();

  // 手动跟随重定向时需要逐跳收集 Set-Cookie；只对 KO TUBE 域名（含自定义 baseUrl 主机）发送。
  const baseHost = (() => {
    try {
      return new URL(baseUrl).hostname.toLowerCase();
    } catch {
      return "";
    }
  })();
  const redirectHosts = new Set([...ALLOWED_HOSTS, baseHost].filter(Boolean));
  const cookies = new Map();
  let sessionReady = false;
  let queue = Promise.resolve();
  let lastFinishedAt = null;

  const cacheKey = (kind, id) => `kotube:${baseUrl}:${kind}:${id}`;

  function cookieHeader() {
    return [...cookies.entries()].map(([name, value]) => `${name}=${value}`).join("; ");
  }

  function absorbCookies(response) {
    if (!response || !response.headers) return;
    let values = [];
    try {
      if (typeof response.headers.getSetCookie === "function") values = response.headers.getSetCookie();
    } catch {
      values = [];
    }
    if (!values || !values.length) {
      let combined = "";
      try {
        combined = response.headers.get("set-cookie") || "";
      } catch {
        combined = "";
      }
      if (combined) values = combined.split(/,(?=\s*[A-Za-z0-9_\-]+=)/);
    }
    for (const raw of values || []) {
      const match = /^\s*([^=;\s]+)=([^;]*)/.exec(String(raw));
      if (match) cookies.set(match[1], match[2]);
      const expired = /max-age\s*=\s*0\b/i.exec(String(raw));
      if (match && expired) cookies.delete(match[1]);
    }
  }

  async function exchange(url) {
    // 相邻的每一次 HTTP 请求（含 /top 预热、302 跟随）都按 delayMs 间隔，且由队列串行。
    if (lastFinishedAt !== null) {
      const remaining = delayMs - (performance.now() - lastFinishedAt);
      if (remaining > 0) await sleep(remaining);
    }
    try {
      const headers = {
        "User-Agent": userAgent,
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "ja,en;q=0.8",
      };
      const cookie = cookieHeader();
      if (cookie) headers.Cookie = cookie;
      const response = await fetchImpl(url, {
        method: "GET",
        headers,
        redirect: "manual",
        signal: AbortSignal.timeout(timeoutMs),
        timeoutSec: Math.max(3, Math.ceil(timeoutMs / 1000)),
      });
      if (!response || typeof response.text !== "function") throw new Error("KO TUBE 请求失败：响应无效");
      absorbCookies(response);
      const status = Number(response.status || 0);
      let location = "";
      try {
        location =
          (response.headers && typeof response.headers.get === "function" && response.headers.get("location")) || "";
      } catch {
        location = "";
      }
      const statusText = response.statusText || "";
      let body = "";
      try {
        body = await response.text();
      } catch {
        body = "";
      }
      return { status, statusText, location, body, url };
    } finally {
      lastFinishedAt = performance.now();
    }
  }

  async function fetchPage(url) {
    let current = url;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
      const result = await exchange(current);
      if (result.status >= 300 && result.status < 400) {
        if (!result.location) throw httpError(result.status, result.statusText);
        const next = safeUrl(result.location, current);
        if (!next || (next.protocol !== "http:" && next.protocol !== "https:")) {
          throw new Error(`KO TUBE 重定向目标无效：${result.location}`);
        }
        if (!redirectHosts.has(next.hostname.toLowerCase())) {
          throw new Error(`KO TUBE 重定向到站外地址，拒绝跟随：${next.href}`);
        }
        current = next.href;
        continue;
      }
      if (result.status < 200 || result.status >= 300) throw httpError(result.status, result.statusText);
      return { html: result.body, url: current };
    }
    throw new Error("KO TUBE 重定向次数过多");
  }

  function schedule(fn) {
    // 队列只负责串行；每次 HTTP 交换的实际间隔由 exchange() 控制，错误仍由调用方的 Promise 处理。
    const run = queue.then(async () => fn());
    queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  async function initSession() {
    if (sessionReady) return;
    const topUrl = new URL(SESSION_TOP_PATH, baseUrl).href;
    const page = await fetchPage(topUrl);
    if (!/id\s*=\s*["']Contents["']/i.test(page.html)) {
      throw new Error(
        "KO TUBE 会话初始化失败：/top 未返回目录页（可能被 18 岁确认页拦截）。适配器只携带站点公开下发的 cookie，不填写年龄确认表单",
      );
    }
    sessionReady = true;
  }

  function requestHtml(url) {
    return schedule(async () => {
      if (!sessionReady) await initSession();
      return fetchPage(url);
    });
  }

  function packageIdForCode(code) {
    const value = cache.get(cacheKey("packageCode", code));
    return typeof value === "string" ? value : "";
  }

  function rememberPackageCode(work, packageId) {
    if (!work || !work.code) return;
    try {
      cache.set(cacheKey("packageCode", work.code), String(packageId));
    } catch {
      // 只读/受限 cache 注入时忽略写入失败。
    }
  }

  async function fetchDetailTarget(target) {
    const key = cacheKey("detail", `${target.kind}:${target.id}`);
    const cached = cache.get(key);
    if (cached) return cloneWork(cached);
    let page;
    try {
      page = await requestHtml(target.url);
    } catch (error) {
      if (error && error.status === 404) {
        throw notFoundError(target.kind === "package" ? `package:${target.id}` : `KT-${target.id}`);
      }
      throw error;
    }
    const work = parseDetailHtml(page.html, target, baseUrl);
    cache.set(key, work);
    if (target.kind === "package") rememberPackageCode(work, target.id);
    return cloneWork(work);
  }

  async function fetchDetail(ref) {
    const target = parseDetailRef(ref, baseUrl, packageIdForCode);
    return fetchDetailTarget(target);
  }

  async function searchSite(keyword) {
    const indexUrl = searchIndexUrlFor(keyword, baseUrl);
    const page = await requestHtml(indexUrl);
    if (!isSearchResultPage(page.html)) {
      throw new Error("KO TUBE 搜索结果页无法识别（可能被 18 岁确认页或会话失效拦截）");
    }
    return extractSearchResults(page.html, baseUrl);
  }

  async function search(query, searchOptions = {}) {
    const keyword = collapseWhitespace(query === undefined || query === null ? "" : String(query));
    const max = normalizeLimit(searchOptions && searchOptions.limit !== undefined ? searchOptions.limit : 8);
    if (!keyword || max === 0) return [];

    // KT-番号 / 纯数字单品 ID：直接取单品详情。站内搜索不索引品番，直取才是有效路径。
    const codeQuery = productIdFromQuery(keyword);
    if (codeQuery) {
      try {
        const work = await fetchDetailTarget({
          kind: "product",
          id: codeQuery.id,
          url: productUrlFor(codeQuery.id, baseUrl),
        });
        return [work];
      } catch (error) {
        if (!isMissingError(error)) throw error;
        // 纯数字也可能是标题里的年份/数字：单品不存在时退回关键词搜索；KT 明确是品番，直接无结果。
        if (codeQuery.kind === "kt") return [];
      }
    }

    const key = cacheKey("search", keyword);
    let summaries = cache.get(key);
    if (!Array.isArray(summaries)) {
      summaries = await searchSite(keyword);
      cache.set(key, summaries);
    }

    const top = summaries.slice(0, max);
    const works = [];
    for (const summary of top) {
      const target = {
        kind: summary.raw.itemType,
        id: summary.raw.itemId,
        url: summary.sourceUrl,
      };
      try {
        // 补全剧情、演员、厂牌、时长与剧照；详情失败时保留结果页真实线索。
        works.push(await fetchDetailTarget(target));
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
