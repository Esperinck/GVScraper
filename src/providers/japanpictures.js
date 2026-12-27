// JAPAN PICTURES（www.japan-pic.com）官方站适配器。仅使用 Node 内置能力。
//
// 2026-12 实测：
// - http://www.japan-pic.com/ 是约 2.4KB 的旧式入口页（Shift_JIS），只有 logo 图片和
//   指向 https://store.japan-pic.com/ 的链接（「サイトを閲覧する」），没有作品列表/搜索入口。
// - http://store.japan-pic.com/ 301 到 HTTPS；但 store 证书已过期，www/apex 证书域名不匹配。
//   按约定不忽略证书校验，因此商店在当前网络下匿名不可达。
// - 商店历史公开路由（Wayback 记录，osCommerce 风格）：/main.php、/product_info.php?products_id=<id>、
//   /cookie_check.php、/refuse_check.php、/brows.php。搜索路由按 osCommerce 惯例取
//   /advanced_search_result.php?keywords=...（商店不可达，未能在实网确认）。
// 适配器保留商店列表/详情解析（证书恢复、换镜像或注入 fetchImpl 时可用），当前真实网络下
// search/fetchDetail 会抛出清晰的中文降级错误；入口页解析可确认唯一公开链接。

export const info = Object.freeze({
  id: "japan_pictures",
  name: "JAPAN PICTURES",
  homepage: "http://www.japan-pic.com/",
  description:
    "JAPAN PICTURES（ジャパン・ピクチャーズ）官方站。入口页仅链接到官方商店 store.japan-pic.com；商店 HTTPS 证书已过期，按约定不忽略校验错误，当前匿名访问只能确认入口页与商店链接。证书恢复后可解析商店搜索/商品详情（番号、标题、简介、发行日、时长、系列、类别、封面）。",
  mode: "按需查询",
  kind: "official",
  hosts: Object.freeze(["www.japan-pic.com", "japan-pic.com", "store.japan-pic.com"]),
  // 公开商品型番（骏河屋书目）：DIGI-050603 / DIGI-100203 / EJAP-00014 / JP-PB2。
  codePrefixes: Object.freeze(["JP", "DIGI", "EJAP"]),
  titleKeywords: Object.freeze([
    "JAPAN PICTURES",
    "JAPAN PICTURES INTERNATIONAL",
    "男白組",
    "パーフェクトBODY",
    "MEGA PANIC",
    "STUD PLAYERS",
  ]),
});

const DEFAULT_BASE_URL = "http://www.japan-pic.com";
const DEFAULT_STORE_URL = "https://store.japan-pic.com";
const DEFAULT_DELAY_MS = 900;
const DEFAULT_TIMEOUT_MS = 30000;
const DEFAULT_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const ALLOWED_HOSTS = new Set(info.hosts);
const CODE_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{1,31}$/;
const SALES_SUFFIX_RE = /[_-](?:DVD|BLU-?RAY|BD|DL|DOWNLOAD|WEB|RENTAL)$/i;
const MAX_RESULTS = 100;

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
  times: "×",
  divide: "÷",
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
  bull: "•",
  deg: "°",
  plusmn: "±",
  ensp: " ",
  emsp: " ",
  thinsp: " ",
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
    .replace(/[\s\u3000]+/g, " ")
    .trim();
}

function htmlToText(fragment) {
  const cleaned = String(fragment ?? "")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|noscript|template)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, " ");
  return collapseWhitespace(decodeEntities(cleaned.replace(/<[^>]*>/g, " ")));
}

function htmlToParagraphs(fragment) {
  let text = String(fragment ?? "").replace(/<!--[\s\S]*?-->/g, "");
  text = text.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, "");
  text = text.replace(/<br\b[^>]*>/gi, "\n").replace(/<\/(?:p|div|li|tr)\s*>/gi, "\n").replace(/<[^>]*>/g, "");
  text = decodeEntities(text).replace(/\u00a0/g, " ");
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.replace(/[ \t\f\v\u3000]+/g, " ").trim());
  while (lines.length && !lines[0]) lines.shift();
  while (lines.length && !lines[lines.length - 1]) lines.pop();
  return lines.join("\n").replace(/\n{3,}/g, "\n\n");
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

function safeUrl(value, base) {
  try {
    return new URL(String(value ?? "").trim(), base);
  } catch {
    return null;
  }
}

function resolveHttpUrl(value, baseUrl) {
  const url = safeUrl(value, baseUrl);
  return url && (url.protocol === "http:" || url.protocol === "https:") ? url.href : "";
}

function pushUnique(list, value) {
  const text = collapseWhitespace(value);
  if (text && !list.includes(text)) list.push(text);
  return list;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** 番号归一：NFKC、去括号与空白、去销售后缀、大写。 */
export function normalizeCode(value) {
  let code = String(value ?? "").normalize("NFKC").trim();
  code = code.replace(/^[\[【「『(（]+|[\]】」』)）]+$/g, "");
  // Work on space-separated sales suffixes before collapsing whitespace (e.g. "EJAP-00014 BLU-RAY").
  while (/[\s\u3000_-]+(?:DVD|BLU-?RAY|BD|DOWNLOAD|RENTAL)$/i.test(code)) {
    code = code.replace(/[\s\u3000_-]+(?:DVD|BLU-?RAY|BD|DOWNLOAD|RENTAL)$/i, "");
  }
  code = code.replace(/[\s\u3000]+/g, "");
  while (SALES_SUFFIX_RE.test(code)) code = code.replace(SALES_SUFFIX_RE, "");
  return code.toUpperCase();
}

function codeKey(value) {
  return normalizeCode(value).replace(/[^A-Z0-9]/g, "");
}

function normalizeCharsetLabel(value) {
  const v = String(value ?? "").trim().toLowerCase().replace(/^["']|["']$/g, "");
  if (!v) return "";
  if (/^(shift[_-]?jis|sjis|s-jis|x-sjis|ms[_-]?kanji|csshiftshits|csShiftJIS|windows-31j|cp932|ms932)$/i.test(v)) {
    return "shift_jis";
  }
  if (/^(euc[_-]?jp|x-euc-jp|cseucpkdfmtjapanese)$/i.test(v)) return "euc-jp";
  if (/^(utf-?8|utf8)$/i.test(v)) return "utf-8";
  if (/^iso-?2022-?jp$/i.test(v)) return "iso-2022-jp";
  return "";
}

function detectCharset(bytes, contentType) {
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return "utf-8";
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) return "utf-16le";
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) return "utf-16be";
  const headerMatch = /charset\s*=\s*["']?([^;"'\s]+)/i.exec(String(contentType ?? ""));
  if (headerMatch) {
    const label = normalizeCharsetLabel(headerMatch[1]);
    if (label) return label;
  }
  const head = Buffer.from(bytes.subarray(0, 8192)).toString("latin1");
  const attrMatch = /<meta\b[^>]*\bcharset\s*=\s*["']?\s*([a-zA-Z0-9._-]+)/i.exec(head);
  if (attrMatch) {
    const label = normalizeCharsetLabel(attrMatch[1]);
    if (label) return label;
  }
  const httpEquiv = /<meta\b[^>]*\bcontent\s*=\s*["'][^"']*charset\s*=\s*([a-zA-Z0-9._-]+)/i.exec(head);
  if (httpEquiv) {
    const label = normalizeCharsetLabel(httpEquiv[1]);
    if (label) return label;
  }
  return "utf-8";
}

function decodeHtml(bytes, contentType) {
  const charset = detectCharset(bytes, contentType);
  let text;
  try {
    text = new TextDecoder(charset).decode(bytes);
  } catch {
    text = new TextDecoder("utf-8").decode(bytes);
  }
  return text.replace(/^\uFEFF/, "");
}

async function readHtml(response) {
  if (response && typeof response.arrayBuffer === "function") {
    let contentType = "";
    try {
      if (response.headers && typeof response.headers.get === "function") {
        contentType = response.headers.get("content-type") || "";
      }
    } catch {
      contentType = "";
    }
    const buffer = await response.arrayBuffer();
    return decodeHtml(new Uint8Array(buffer), contentType);
  }
  if (response && typeof response.text === "function") return await response.text();
  throw new Error("JAPAN PICTURES 请求失败：响应无效");
}

/** 解析公开入口页（http://www.japan-pic.com/）：标题、商店链接与图片。 */
export function parseEntryPage(html, baseUrl = DEFAULT_BASE_URL) {
  const text = String(html ?? "");
  if (!text.trim()) throw new Error("JAPAN PICTURES 入口页为空");
  const titleMatch = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(text);
  const title = titleMatch ? htmlToText(titleMatch[1]) : "";
  const images = [];
  const imgRe = /<img\b([^>]*)>/gi;
  let imgMatch;
  while ((imgMatch = imgRe.exec(text)) !== null) {
    const src = getAttribute(imgMatch[1], "src");
    const resolved = resolveHttpUrl(src, baseUrl);
    if (resolved) pushUnique(images, resolved);
  }
  let storeUrl = "";
  for (const anchor of extractAnchors(text)) {
    const url = safeUrl(anchor.href, baseUrl);
    if (url && url.hostname.toLowerCase() === "store.japan-pic.com") {
      storeUrl = url.href;
      break;
    }
  }
  const looksLikeEntry =
    /JAPAN\s*PICTURES/i.test(title) || /JAPAN\s*PICTURES/i.test(htmlToText(text)) || Boolean(storeUrl);
  if (!looksLikeEntry) throw new Error("JAPAN PICTURES 入口页结构无法识别");
  return { title, storeUrl, images, noindex: /noindex/i.test(text) };
}

/** 商店年龄确认/同意/错误页判定：不绕过，直接降级。 */
export function isAccessGatePage(html) {
  const text = String(html ?? "");
  if (!text.trim()) return false;
  if (/(?:refuse_check|cookie_check)\.php/i.test(text)) return true;
  if (/name\s*=\s*["'](?:age_check|age_confirm|confirmation|refuse)["']/i.test(text)) return true;
  if (
    /(?:年齢確認|18歳未満|18才未満|成人向け|アダルトコンテンツ|同意の上)/.test(text) &&
    /(?:同意|入場|はい|確認|お進み)/.test(text)
  ) {
    return true;
  }
  if (/<title\b[^>]*>[\s\S]*?(?:エラー|ERROR)[\s\S]*?<\/title>/i.test(text) && /ファイルが見つかりません|File not found/i.test(text)) {
    return true;
  }
  return false;
}

function parseDateParts(year, month, day) {
  const y = Number(year);
  const m = Number(month);
  const d = Number(day);
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return null;
  return `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

function parseDateText(fragment) {
  const text = htmlToText(fragment).normalize("NFKC");
  const match = /(?:発売日|発売|リリース日)?\s*[:：]?\s*(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})日?/.exec(text);
  return match ? parseDateParts(match[1], match[2], match[3]) : null;
}

function extractFieldPairs(html) {
  const pairs = [];
  let match;
  const dtRe = /<dt\b[^>]*>([\s\S]*?)<\/dt>\s*<dd\b[^>]*>([\s\S]*?)<\/dd>/gi;
  while ((match = dtRe.exec(html)) !== null) {
    pairs.push({ name: htmlToText(match[1]).replace(/\s+/g, ""), html: match[2] });
  }
  const thRe = /<tr\b[^>]*>\s*<th\b[^>]*>([\s\S]*?)<\/th>\s*<td\b[^>]*>([\s\S]*?)<\/td>\s*<\/tr>/gi;
  while ((match = thRe.exec(html)) !== null) {
    pairs.push({ name: htmlToText(match[1]).replace(/\s+/g, ""), html: match[2] });
  }
  const tdRe = /<tr\b[^>]*>\s*<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>\s*<td\b[^>]*>([\s\S]*?)<\/td>\s*<\/tr>/gi;
  while ((match = tdRe.exec(html)) !== null) {
    const name = htmlToText(match[1]).replace(/\s+/g, "");
    if (!name || name.length > 24) continue;
    pairs.push({ name, html: match[2] });
  }
  return pairs;
}

function findField(pairs, labels) {
  for (const label of labels) {
    const found = pairs.find((pair) => pair.name.includes(label));
    if (found) return found.html;
  }
  return "";
}

function splitList(fragment) {
  return htmlToText(fragment)
    .split(/[、,，\/／|｜]+/)
    .map((part) => part.trim())
    .filter(Boolean);
}

function extractProductImages(html, baseUrl) {
  const urls = [];
  const og = /<meta\b[^>]*(?:property|name)\s*=\s*["']og:image["'][^>]*content\s*=\s*["']([^"']+)["']/i.exec(html);
  if (og) {
    const resolved = resolveHttpUrl(og[1], baseUrl);
    if (resolved) pushUnique(urls, resolved);
  }
  const isLayoutImage = (url) =>
    /\/images\/t1\//i.test(url) ||
    /(?:pixel_trans|spacer|logo|header_\d|button_|bbg1|bblk|q3|h\d)\.(?:gif|jpe?g|png)/i.test(url);
  const anchorRe = /<a\b([^>]*)>/gi;
  let anchorMatch;
  while ((anchorMatch = anchorRe.exec(html)) !== null) {
    const href = getAttribute(anchorMatch[1], "href");
    if (!/\.(?:jpe?g|png|webp)(?:$|[?#])/i.test(href)) continue;
    const resolved = resolveHttpUrl(href, baseUrl);
    if (resolved && !isLayoutImage(resolved)) pushUnique(urls, resolved);
  }
  const imgRe = /<img\b([^>]*)>/gi;
  let imgMatch;
  while ((imgMatch = imgRe.exec(html)) !== null) {
    const src = getAttribute(imgMatch[1], "src") || getAttribute(imgMatch[1], "data-src");
    const resolved = resolveHttpUrl(src, baseUrl);
    if (resolved && !isLayoutImage(resolved)) pushUnique(urls, resolved);
  }
  return urls;
}

function extractProductTitle(html) {
  const candidates = [
    /<t[dh]\b[^>]*class\s*=\s*["'][^"']*\b(?:pageHeading|product_name|productName)\b[^"']*["'][^>]*>([\s\S]*?)<\/t[dh]>/i,
    /<h[12]\b[^>]*class\s*=\s*["'][^"']*\b(?:product_name|productName|product-name)\b[^"']*["'][^>]*>([\s\S]*?)<\/h[12]>/i,
    /<h1\b[^>]*>([\s\S]*?)<\/h1>/i,
  ];
  for (const pattern of candidates) {
    const match = pattern.exec(html);
    if (!match) continue;
    const text = htmlToText(match[1]);
    if (text && !/^(?:商品詳細|商品情報|検索結果|クッキーについて|ログイン|エラー)$/.test(text)) return text;
  }
  const titleTag = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  let text = titleTag ? htmlToText(titleTag[1]) : "";
  text = text.replace(/\s*[-｜|]\s*JAPAN PICTURES(?:\s+INTERNATIONAL)?\s*$/i, "").trim();
  if (!text || /^JAPAN PICTURES(?:\s+INTERNATIONAL)?$/i.test(text)) return "";
  return text;
}

function productIdFromHref(href, baseUrl) {
  const url = safeUrl(href, baseUrl);
  if (!url) return "";
  if (!/\/product_info\.php$/i.test(url.pathname)) return "";
  const id = String(url.searchParams.get("products_id") ?? "").trim();
  return /^\d{1,9}$/.test(id) ? id : "";
}

function baseWork(extra = {}) {
  return {
    source: info.id,
    externalId: "",
    sourceUrl: "",
    code: "",
    title: "",
    originalTitle: "",
    plot: "",
    releaseDate: null,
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
    raw: {},
    ...extra,
  };
}

function cloneWork(work) {
  return structuredClone(work);
}

function extractListings(html, baseUrl) {
  const items = [];
  const seen = new Set();
  for (const anchor of extractAnchors(html)) {
    const productId = productIdFromHref(anchor.href, baseUrl);
    if (!productId || seen.has(productId)) continue;
    const img = /<img\b([^>]*)>/i.exec(anchor.html);
    const alt = img ? collapseWhitespace(getAttribute(img[1], "alt")) : "";
    const linkText = htmlToText(anchor.html.replace(/<img\b[^>]*>/gi, " "));
    const title = linkText || alt;
    if (!title) continue;
    seen.add(productId);
    items.push(
      baseWork({
        externalId: productId,
        sourceUrl: new URL(`/product_info.php?products_id=${productId}`, baseUrl).href,
        title,
        originalTitle: title,
        raw: { productId, listing: "search" },
      }),
    );
  }
  return items;
}

function parseProductHtml(html, { productId, baseUrl, storeBaseUrl }) {
  if (isAccessGatePage(html)) {
    const error = new Error("JAPAN PICTURES 商店返回年龄确认/同意页，匿名无法读取商品详情");
    error.code = "JAPANPICTURES_AGE_GATE";
    throw error;
  }
  const title = extractProductTitle(html);
  if (!title) {
    const error = new Error(`JAPAN PICTURES 商品详情页无法识别（products_id=${productId}）`);
    error.code = "JAPANPICTURES_DETAIL_UNRECOGNIZED";
    throw error;
  }
  const pairs = extractFieldPairs(html);
  const codeField = htmlToText(findField(pairs, ["型番", "品番", "商品番号", "商品コード", "モデル番号"]));
  const code = codeField ? normalizeCode(codeField) : "";
  const plotField = findField(pairs, ["商品説明", "説明", "コメント", "詳細"]);
  let plot = plotField ? htmlToParagraphs(plotField) : "";
  if (!plot) {
    const desc = /<(?:td|div|p)\b[^>]*class\s*=\s*["'][^"']*\bproduct_description\b[^"']*["'][^>]*>([\s\S]*?)<\/(?:td|div|p)>/i.exec(html);
    if (desc) plot = htmlToParagraphs(desc[1]);
  }
  const dateField = findField(pairs, ["発売日", "発売"]);
  const releaseDate = dateField ? parseDateText(dateField) : null;
  const runtimeField = findField(pairs, ["収録時間", "再生時間"]);
  const runtimeMatch = /(\d+)\s*分/.exec(htmlToText(runtimeField).normalize("NFKC"));
  const runtime = runtimeMatch ? Number(runtimeMatch[1]) || null : null;
  const label = htmlToText(findField(pairs, ["レーベル", "ブランド"]));
  const studio = htmlToText(findField(pairs, ["メーカー"])) || "JAPAN PICTURES";
  const series = htmlToText(findField(pairs, ["シリーズ"]));
  const actorField = findField(pairs, ["出演", "出演者", "モデル"]);
  const actors = splitList(actorField)
    .filter((name) => !/^[0-9]+$/.test(name))
    .map((name) => ({ name }));
  const tags = splitList(findField(pairs, ["ジャンル", "カテゴリ", "タグ"]));
  const images = extractProductImages(html, storeBaseUrl || baseUrl);
  const coverUrl = images[0] || "";
  const sampleImages = images.slice(1);
  return baseWork({
    externalId: String(productId),
    sourceUrl: new URL(`/product_info.php?products_id=${productId}`, storeBaseUrl || baseUrl).href,
    code,
    title,
    originalTitle: title,
    plot,
    releaseDate,
    runtime,
    studio,
    label,
    series,
    coverUrl,
    fanartUrl: sampleImages[0] || "",
    sampleImages,
    actors,
    tags,
    raw: {
      productId: String(productId),
      listing: "detail",
      storeRoute: "/product_info.php",
      restricted: false,
    },
  });
}

function fold(value) {
  return String(value ?? "").normalize("NFKC").trim().toLowerCase();
}

function compact(value) {
  return fold(value).replace(/[^\p{L}\p{N}]+/gu, "");
}

function relevanceScore(work, query) {
  const q = fold(query);
  const qCompact = compact(query);
  if (!qCompact) return 0;
  const code = codeKey(work.code || work.externalId);
  const title = fold(work.title);
  const titleCompact = compact(work.title);
  let score = 0;
  const qKey = codeKey(query);
  if (code && qKey) {
    if (code === qKey) score += 1200;
    else if (qKey.length >= 3 && code.startsWith(qKey)) score += 600;
    else if (qKey.length >= 4 && code.includes(qKey)) score += 180;
  }
  if (title) {
    if (title === q || (titleCompact && titleCompact === qCompact)) score += 1000;
    else if (title.startsWith(q) || (qCompact && titleCompact.startsWith(qCompact))) score += 750;
    else if (title.includes(q) || (qCompact && titleCompact.includes(qCompact))) score += 550;
  }
  return score;
}

function rankWorks(works, query) {
  return works
    .map((work, index) => ({ work, index, score: relevanceScore(work, query) }))
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map((entry) => entry.work);
}

function normalizeLimit(value) {
  if (value === undefined) return 8;
  const number = Number(value);
  if (Number.isNaN(number) || number <= 0) return 0;
  if (!Number.isFinite(number)) return MAX_RESULTS;
  return Math.min(MAX_RESULTS, Math.floor(number));
}

function normalizeBaseUrl(value, fallback, label) {
  const raw = value === undefined || value === null || String(value).trim() === "" ? fallback : String(value).trim();
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`JAPAN PICTURES 的 ${label} 不是有效 URL`);
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error(`JAPAN PICTURES 的 ${label} 仅支持 http/https`);
  }
  url.hash = "";
  url.search = "";
  return url.href.replace(/\/+$/, "");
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
  if (parsed.username || parsed.password) return false;
  return ALLOWED_HOSTS.has(parsed.hostname.toLowerCase());
}

function searchUrlFor(keyword, storeBaseUrl) {
  const url = new URL("/advanced_search_result.php", storeBaseUrl);
  url.searchParams.set("keywords", keyword);
  url.searchParams.set("search_in_description", "1");
  url.searchParams.set("inc_subcat", "1");
  return url.href;
}

function detailUrlFor(productId, storeBaseUrl) {
  const url = new URL("/product_info.php", storeBaseUrl);
  url.searchParams.set("products_id", String(productId));
  return url.href;
}

function parseDetailRef(ref, baseUrl, storeBaseUrl) {
  let value = ref;
  if (value && typeof value === "object") value = value.sourceUrl || value.externalId || value.url || "";
  if (typeof value === "number" && Number.isInteger(value) && value > 0) return { productId: String(value) };
  if (typeof value !== "string") throw new TypeError("JAPAN PICTURES 需要番号、products_id 或详情页 URL 字符串");
  let trimmed = value.trim();
  if (!trimmed) throw new Error("JAPAN PICTURES 需要番号、products_id 或详情页 URL");

  const prefixed = trimmed.replace(/^(?:japan_pictures|japanpictures|japan-pictures|jppic):/i, "");
  if (prefixed !== trimmed) {
    trimmed = prefixed.trim();
    if (/^\d{1,9}$/.test(trimmed)) return { productId: trimmed };
  }

  const looksLikeUrl =
    /^[a-z][a-z0-9+.-]*:/i.test(trimmed) ||
    trimmed.startsWith("/") ||
    trimmed.includes("product_info.php") ||
    trimmed.includes("products_id=");
  if (looksLikeUrl) {
    const url = safeUrl(trimmed, storeBaseUrl);
    if (!url) throw new Error(`无效的 JAPAN PICTURES 详情页 URL：${trimmed}`);
    if (!supportsUrl(url.href)) throw new Error("仅支持 japan-pic.com / store.japan-pic.com 域名的 JAPAN PICTURES 页面");
    if (/\/product_info\.php$/i.test(url.pathname)) {
      const id = String(url.searchParams.get("products_id") ?? "").trim();
      if (!/^\d{1,9}$/.test(id)) throw new Error("JAPAN PICTURES 详情页 URL 缺少有效的 products_id");
      return { productId: id };
    }
    throw new Error("JAPAN PICTURES 仅支持 /product_info.php?products_id=<数字> 商品详情页 URL");
  }

  if (/^\d{1,9}$/.test(trimmed)) return { productId: trimmed };
  if (!CODE_RE.test(trimmed)) throw new Error(`无效的 JAPAN PICTURES 作品番号：${trimmed}`);
  const code = normalizeCode(trimmed);
  if (!code) throw new Error(`无效的 JAPAN PICTURES 作品番号：${trimmed}`);
  return { code };
}

export function createProvider(options = {}) {
  const opts = options && typeof options === "object" ? options : {};
  const baseUrl = normalizeBaseUrl(opts.baseUrl, DEFAULT_BASE_URL, "baseUrl");
  const storeBaseUrl = normalizeBaseUrl(opts.storeBaseUrl, DEFAULT_STORE_URL, "storeBaseUrl");
  const delayMs = opts.delayMs === undefined ? DEFAULT_DELAY_MS : Number(opts.delayMs);
  if (!Number.isFinite(delayMs) || delayMs < 0) throw new RangeError("JAPAN PICTURES 的 delayMs 必须是非负数字");
  const timeoutMs = opts.timeoutMs === undefined ? DEFAULT_TIMEOUT_MS : Number(opts.timeoutMs);
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) throw new RangeError("JAPAN PICTURES 的 timeoutMs 必须是正数");
  const fetchImpl = opts.fetchImpl === undefined ? globalThis.fetch : opts.fetchImpl;
  if (typeof fetchImpl !== "function") throw new TypeError("JAPAN PICTURES 需要可用的 fetchImpl");
  const userAgent = opts.userAgent === undefined || opts.userAgent === null ? DEFAULT_USER_AGENT : String(opts.userAgent);
  const cache =
    opts.cache && typeof opts.cache.get === "function" && typeof opts.cache.set === "function" ? opts.cache : new Map();

  let queue = Promise.resolve();
  let lastFinishedAt = null;
  const cacheKey = (kind, id) => `japan_pictures:${baseUrl}:${storeBaseUrl}:${kind}:${id}`;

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
          timeoutSec: Math.max(3, Math.ceil(timeoutMs / 1000)),
        });
        if (!response || (typeof response.text !== "function" && typeof response.arrayBuffer !== "function")) {
          throw new Error("JAPAN PICTURES 请求失败：响应无效");
        }
        if (
          response.ok === false ||
          (typeof response.status === "number" && (response.status < 200 || response.status >= 300))
        ) {
          const detail = response.statusText ? ` ${response.statusText}` : "";
          const error = new Error(`JAPAN PICTURES 请求失败：HTTP ${response.status}${detail}`);
          error.status = response.status;
          throw error;
        }
        return await readHtml(response);
      } finally {
        lastFinishedAt = performance.now();
      }
    });
    // 队列只负责串行与间隔，错误仍由调用方的 Promise 处理。
    queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  function isCertificateFailure(error) {
    let current = error;
    for (let depth = 0; current && depth < 4; depth += 1) {
      const code = String(current.code || "");
      if (
        /CERT|TLS|SSL|SELF_SIGNED|UNABLE_TO_VERIFY|HOSTNAME/i.test(code) ||
        /certificate|CERT_|SSL|TLS|self[- ]signed|证书/i.test(String(current.message || ""))
      ) {
        return true;
      }
      current = current.cause;
    }
    return false;
  }

  function storeFailure(error, entry) {
    const cert = isCertificateFailure(error);
    const reason = cert ? "HTTPS 证书已过期或域名不匹配（按约定不忽略证书校验）" : "请求失败";
    const link = (entry && entry.storeUrl) || `${storeBaseUrl}/`;
    const message = cert
      ? `JAPAN PICTURES 官方商店无法匿名访问：${reason}。入口页公开链接为 ${link}，没有其他公开作品数据。`
      : `JAPAN PICTURES 官方商店请求失败：${String(error && error.message ? error.message : error)}。入口页公开链接为 ${link}。`;
    const wrapped = new Error(message);
    wrapped.code = "JAPANPICTURES_STORE_UNREACHABLE";
    wrapped.cause = error;
    return wrapped;
  }

  function gateError() {
    const error = new Error(
      "JAPAN PICTURES 商店被年龄确认/同意页（refuse_check.php / cookie_check.php）拦截；适配器不处理此类确认，也不绕过登录，当前只能确认入口页与商店链接。",
    );
    error.code = "JAPANPICTURES_AGE_GATE";
    return error;
  }

  function remember(kind, id, loader) {
    const key = cacheKey(kind, id);
    const cached = cache.get(key);
    if (cached !== undefined) return Promise.resolve(cached);
    const promise = Promise.resolve()
      .then(loader)
      .then((value) => {
        try {
          cache.set(key, value);
        } catch {
          // 只读/受限 cache 注入时忽略写入失败。
        }
        return value;
      });
    return promise;
  }

  function loadEntry() {
    return remember("entry", "index", async () => {
      const html = await request(new URL("/", baseUrl).href);
      return parseEntryPage(html, baseUrl);
    });
  }

  async function entryForDiagnostic() {
    try {
      return await loadEntry();
    } catch {
      return null;
    }
  }

  async function storeGet(url) {
    let html;
    try {
      html = await request(url);
    } catch (error) {
      if (error && error.code === "JAPANPICTURES_AGE_GATE") throw error;
      throw storeFailure(error, await entryForDiagnostic());
    }
    if (isAccessGatePage(html)) throw gateError();
    return html;
  }

  async function fetchProduct(productId) {
    const key = cacheKey("detail", productId);
    const cached = cache.get(key);
    if (cached) return cloneWork(cached);
    const html = await storeGet(detailUrlFor(productId, storeBaseUrl));
    const work = parseProductHtml(html, { productId, baseUrl, storeBaseUrl });
    try {
      cache.set(key, work);
    } catch {
      // ignore cache write failure
    }
    return cloneWork(work);
  }

  async function fetchDetail(ref) {
    const parsed = parseDetailRef(ref, baseUrl, storeBaseUrl);
    if (parsed.productId) return fetchProduct(parsed.productId);

    const code = parsed.code;
    const key = cacheKey("code", codeKey(code));
    const cached = cache.get(key);
    if (cached) return cloneWork(cached);
    const html = await storeGet(searchUrlFor(code, storeBaseUrl));
    const items = extractListings(html, storeBaseUrl);
    const match = items.find((item) => {
      const titleCode = normalizeCode((item.title.match(/^[A-Za-z0-9][A-Za-z0-9._-]{1,31}/) || [""])[0]);
      return codeKey(item.code) === codeKey(code) || (titleCode && codeKey(titleCode) === codeKey(code));
    });
    if (!match) throw new Error(`JAPAN PICTURES 未找到作品：${code}`);
    const work = await fetchProduct(match.externalId);
    if (codeKey(work.code) !== codeKey(code)) {
      const error = new Error(`JAPAN PICTURES 未找到番号一致的作品：${code}`);
      error.code = "JAPANPICTURES_NOT_FOUND";
      throw error;
    }
    try {
      cache.set(key, work);
    } catch {
      // ignore cache write failure
    }
    return cloneWork(work);
  }

  async function search(query, searchOptions = {}) {
    const keyword = collapseWhitespace(query === undefined || query === null ? "" : String(query));
    const max = normalizeLimit(searchOptions && searchOptions.limit !== undefined ? searchOptions.limit : 8);
    if (!keyword || max === 0) return [];

    const key = cacheKey("list", keyword);
    let items = cache.get(key);
    if (!Array.isArray(items)) {
      const html = await storeGet(searchUrlFor(keyword, storeBaseUrl));
      items = extractListings(html, storeBaseUrl);
      try {
        cache.set(key, items);
      } catch {
        // ignore cache write failure
      }
    }
    if (!items.length) return [];

    const top = rankWorks(items, keyword).slice(0, max);
    const works = [];
    for (const summary of top) {
      try {
        works.push(await fetchProduct(summary.externalId));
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
