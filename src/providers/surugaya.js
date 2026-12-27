// 駿河屋（Surugaya，www.suruga-ya.jp）中古/新品通販公开页面适配器。仅使用 Node 内置能力。
//
// 实测与公开资料（2026-12）：
// - 搜索页：GET /search?category=&search_word=<关键词>&searchbox=1，服务端渲染商品卡片。
//   搜索 URL 不要带 adult_s：adult_s=3 会把检索范围缩成 R18 子集，普通商品反而搜不到。
// - 18 禁条目的标题/链接在未确认年龄时会被服务端抹空；站点用年龄确认 Cookie
//   safe_search_option=3; safe_search_expired=3 才返回完整条目。本适配器默认携带这两个 Cookie
//   （等价于在浏览器里确认「18歳以上」），不登录、不求解任何验证码。
// - 搜索卡片：div.item，含 h3.product-name、.photo_box img（photo.php?shinaban=...）、
//   p.brand、p.release_date、.item_price、p.condition。成人条目带 r18 图标或分类文字。
// - 详情页：/product/detail/<商品编号>（数字如 131901604，或字母数字如 ZHORO49041）。
//   标题在 h1；规格表 table.tbl_product_info 的 th/td 给出 管理番号/メーカー/発売日/定価/型番；
//   售价来自页面前部的「中古/新品/予約 … 円 (税込)」，要排除「その他の状態を選ぶ」「他のショップ」。
// - 駿河屋现在挂 Cloudflare 人机校验：本机直连首页/搜索/详情均为 HTTP 403 + Cf-Mitigated: challenge。
//   本适配器识别校验页并明确报错，不做任何绕过；能否实际取数取决于运行环境的网络出口。
// - 标准销售详情页通常没有 JAN（JAN 多见于 /kaitori/kaitori_detail/ 買取页）；若详情表出现 JAN 行会解析，
//   不额外请求買取页。演员/导演/系列/时长/评分在公开页没有，保持空值，不编造。
// - 图片：og:image 或 #item_image；photo.php?shinaban=<id> 的缩略图改写为无校验的
//   https://cdn.suruga-ya.jp/database/pics/game/<id>.jpg（公开资料实测可跨站访问），并过滤占位图。

import { cleanCode, codeMatchKeys, workCodeKeys } from "../codes.js";
import { isPlaceholderImageUrl } from "../images.js";

export const info = Object.freeze({
  id: "surugaya",
  name: "駿河屋 Surugaya",
  homepage: "https://www.suruga-ya.jp/",
  description:
    "駿河屋（中古/新品通販）公开商品页：按关键词或型番检索，解析标题、メーカー、型番、発売日、定価、售价/中古新品状态、类别与封面；成人商品使用站点公开的年龄确认 Cookie safe_search_option=3，遇到 Cloudflare 人机校验/年龄确认页会明确报错，不绕过。",
  mode: "按需查询",
  kind: "distributor",
  hosts: Object.freeze(["www.suruga-ya.jp", "suruga-ya.jp"]),
  imageHosts: Object.freeze(["cdn.suruga-ya.jp"]),
  // 以下前缀均在駿河屋商品页的型番栏实际出现：KPAN/KBEA（KO 系）、KPP（Capybara/HUNK 系）、
  // HNK/WIG（GAMES VIDEO 系）、COAVBSD/WEBSDV/CODTDV（COAT 系）。
  codePrefixes: Object.freeze(["KPAN", "KBEA", "KPP", "HNK", "WIG", "COAVBSD", "WEBSDV", "CODTDV"]),
  titleKeywords: Object.freeze(["ゲイDVD", "駿河屋", "Surugaya"]),
});

export class SurugayaError extends Error {
  constructor(message, { status = null, url = "", code = "", cause } = {}) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = "SurugayaError";
    this.status = status;
    this.url = url;
    this.code = code;
  }
}

const DEFAULT_BASE_URL = "https://www.suruga-ya.jp";
const DEFAULT_DELAY_MS = 900;
const DEFAULT_TIMEOUT_MS = 30000;
const DEFAULT_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const ALLOWED_HOSTS = new Set(info.hosts);
const AGE_CONFIRM_COOKIE = "safe_search_option=3; safe_search_expired=3";
const SEARCH_PATH = "/search";
const DETAIL_PATH_RE = /^\/product\/detail\/([A-Za-z0-9_-]+)$/;
// 商品编号：数字（131901604）或字母+数字（ZSIN630 / ZHORO49041 / ZHOU103337）。
const PRODUCT_ID_RE = /^(?:\d{6,12}|[A-Za-z]{2,8}\d{2,10}[A-Za-z]?)$/;
const DEFAULT_LIMIT = 8;
const MAX_RESULTS = 120;
const MIN_DETAIL_FETCH = 4;
const SALES_SUFFIX_RE = /_(?:DVD|BLU-?RAY|BD|DL|DOWNLOAD|WEB|RENTAL)$/i;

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

function stripNonContent(html) {
  return String(html ?? "")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|noscript|template)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, " ");
}

function htmlToText(fragment) {
  return collapseWhitespace(decodeEntities(stripNonContent(fragment).replace(/<[^>]*>/g, " ")));
}

function htmlToTextWithBreaks(fragment) {
  const broken = stripNonContent(fragment)
    .replace(/<br\b[^>]*>/gi, "\n")
    .replace(/<\/(?:p|div|li|h[1-6])\s*>/gi, "\n")
    .replace(/<[^>]*>/g, " ");
  return decodeEntities(broken)
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.replace(/[ \t\f\v]+/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function getAttribute(attrs, name) {
  const pattern = new RegExp(`(?:^|\\s)${escapeRegExp(name)}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'=<>\`]+))`, "i");
  const match = pattern.exec(String(attrs ?? ""));
  if (!match) return "";
  return decodeEntities(match[1] ?? match[2] ?? match[3] ?? "");
}

function hasClassToken(attrs, token) {
  const cls = getAttribute(attrs, "class");
  return cls.split(/\s+/).some((part) => part.toLowerCase() === token.toLowerCase());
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

function metaContent(html, key) {
  const re = /<meta\b([^>]*)>/gi;
  let match;
  const target = String(key ?? "").toLowerCase();
  while ((match = re.exec(String(html ?? ""))) !== null) {
    const name = getAttribute(match[1], "name") || getAttribute(match[1], "property");
    if (name.toLowerCase() === target) return getAttribute(match[1], "content");
  }
  return "";
}

// 取出 class 含指定 token 的成对标签内部 HTML（支持嵌套同类标签）；className 为空时匹配所有该类标签。
function extractBlocks(html, tagName, className = "") {
  const text = stripNonContent(html);
  const openRe = new RegExp(`<${tagName}\\b([^>]*)>`, "gi");
  const tagRe = new RegExp(`<\\/?${tagName}\\b[^>]*>`, "gi");
  const blocks = [];
  let match;
  while ((match = openRe.exec(text)) !== null) {
    if (className && !hasClassToken(match[1], className)) continue;
    const start = openRe.lastIndex;
    tagRe.lastIndex = start;
    let depth = 1;
    let inner = null;
    let end = -1;
    let tagMatch;
    while ((tagMatch = tagRe.exec(text)) !== null) {
      if (/^<\//.test(tagMatch[0])) depth -= 1;
      else depth += 1;
      if (depth === 0) {
        inner = text.slice(start, tagMatch.index);
        end = tagMatch.index + tagMatch[0].length;
        break;
      }
    }
    if (inner === null) continue;
    blocks.push(inner);
    openRe.lastIndex = end;
  }
  return blocks;
}

function firstBlockByClass(html, token, tags = ["div", "p", "span"]) {
  for (const tag of tags) {
    const blocks = extractBlocks(html, tag, token);
    if (blocks.length) return blocks[0];
  }
  return "";
}

// 按 id 取元素内部 HTML（仍做同类标签深度配对）。
function extractBlockById(html, id) {
  const text = stripNonContent(html);
  const openRe = new RegExp(`<([a-zA-Z][\\w:-]*)\\b[^>]*\\bid\\s*=\\s*["']${escapeRegExp(id)}["'][^>]*>`, "i");
  const match = openRe.exec(text);
  if (!match) return "";
  const tagName = match[1];
  const start = match.index + match[0].length;
  const tagRe = new RegExp(`<\\/?${tagName}\\b[^>]*>`, "gi");
  tagRe.lastIndex = start;
  let depth = 1;
  let tagMatch;
  while ((tagMatch = tagRe.exec(text)) !== null) {
    if (/^<\//.test(tagMatch[0])) depth -= 1;
    else depth += 1;
    if (depth === 0) return text.slice(start, tagMatch.index);
  }
  return "";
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

function firstImgAttrs(fragment) {
  const match = /<img\b([^>]*)>/i.exec(String(fragment ?? ""));
  return match ? match[1] : "";
}

function imgSrc(attrs) {
  return (
    getAttribute(attrs, "src") ||
    getAttribute(attrs, "data-src") ||
    getAttribute(attrs, "data-original") ||
    getAttribute(attrs, "data-lazy-src")
  );
}

function imgCandidates(attrs) {
  const seen = new Set();
  const out = [];
  for (const name of ["src", "data-src", "data-original", "data-lazy-src"]) {
    const value = getAttribute(attrs, name);
    if (value && !seen.has(value)) {
      seen.add(value);
      out.push(value);
    }
  }
  return out;
}

function productIdFromHref(href, baseUrl) {
  const url = safeUrl(href, baseUrl);
  if (!url || !ALLOWED_HOSTS.has(url.hostname.toLowerCase())) return "";
  const match = DETAIL_PATH_RE.exec(url.pathname.replace(/\/+$/, ""));
  return match ? match[1] : "";
}

// 駿河屋的 CDN 直链：photo.php?shinaban=<id> → cdn.suruga-ya.jp/database/pics/game/<id>.jpg。
function cdnImageUrl(imageUrl) {
  let value = String(imageUrl ?? "").trim();
  if (!value) return "";
  if (value.startsWith("//")) value = `https:${value}`;
  let parsed;
  try {
    parsed = new URL(value, "https://www.suruga-ya.jp/");
  } catch {
    return "";
  }
  if (!/(^|\.)suruga-ya\.jp$/i.test(parsed.hostname)) return "";
  if (!/\/database\/photo\.php$/i.test(parsed.pathname)) return "";
  const shinaban = String(parsed.searchParams.get("shinaban") ?? "").trim();
  if (!/^[A-Za-z0-9]+$/.test(shinaban)) return "";
  return `https://cdn.suruga-ya.jp/database/pics/game/${shinaban.toLowerCase()}.jpg`;
}

function bestImageUrl(raw, baseUrl) {
  const resolved = resolveHttpUrl(raw, baseUrl);
  if (!resolved) return "";
  const cdn = cdnImageUrl(resolved);
  const chosen = cdn || resolved;
  return isPlaceholderImageUrl(chosen) ? "" : chosen;
}

function firstImageFrom(fragment, baseUrl, { preferPhoto = false } = {}) {
  const imgs = [...String(fragment ?? "").matchAll(/<img\b([^>]*)>/gi)].map((m) => m[1]);
  if (!imgs.length) return "";
  const ordered = preferPhoto
    ? [...imgs].sort((a, b) => Number(/photo\.php/i.test(imgSrc(b))) - Number(/photo\.php/i.test(imgSrc(a))))
    : imgs;
  for (const attrs of ordered) {
    const candidates = imgCandidates(attrs);
    const orderedCandidates = preferPhoto
      ? [...candidates].sort((a, b) => Number(/photo\.php/i.test(b)) - Number(/photo\.php/i.test(a)))
      : candidates;
    for (const raw of orderedCandidates) {
      const url = bestImageUrl(raw, baseUrl);
      if (url) return url;
    }
  }
  return "";
}

// ---------- 番号与日期 ----------

export function normalizeCode(value) {
  let code = cleanCode(value).replace(/[‐‑‒–—―−ー]/g, "-").replace(/_/g, "-");
  // 駿河屋型番基本写成 PREFIX-123（KPP-062 / HNK-075）；无连字符写法也归一成带连字符。
  const match = /^([A-Z]{2,12})-?(\d{1,6})([A-Z]{1,2})?$/.exec(code.replace(/-/g, ""));
  if (match) return `${match[1]}-${match[2]}${match[3] || ""}`;
  return code;
}

function compact(value) {
  return String(value ?? "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "");
}

function fold(value) {
  return String(value ?? "").normalize("NFKC").trim().toLowerCase();
}

// 从「KPP-1132」「KPAN067」「KPAN-043 タイトル」里取作品编号；纯关键词返回空串。
function extractQueryCode(query) {
  const text = String(query ?? "").normalize("NFKC").trim();
  const match =
    /(?:^|[^A-Za-z0-9])([A-Za-z]{2,10})[-_\s]?(\d{1,6})([A-Za-z]{1,2})?(?=$|[^A-Za-z0-9])/.exec(text);
  if (!match) return "";
  return `${match[1]}-${match[2]}${match[3] || ""}`;
}

function isCodePrefixQuery(query) {
  return /^[A-Za-z]{2,10}[-_]?$/.test(String(query ?? "").normalize("NFKC").trim());
}

function normalizeBaseUrl(value) {
  const raw =
    value === undefined || value === null || String(value).trim() === "" ? DEFAULT_BASE_URL : String(value).trim();
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("駿河屋 的 baseUrl 不是有效 URL");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("駿河屋 的 baseUrl 仅支持 http/https");
  }
  url.hash = "";
  url.search = "";
  return url.href.replace(/\/+$/, "");
}

function searchUrlFor(keyword, baseUrl) {
  const url = new URL(SEARCH_PATH, baseUrl);
  url.searchParams.set("category", "");
  url.searchParams.set("search_word", keyword);
  url.searchParams.set("searchbox", "1");
  return url.href;
}

function detailUrlFor(productId, baseUrl) {
  return new URL(`/product/detail/${encodeURIComponent(productId)}`, baseUrl).href;
}

function parseDateText(value) {
  const text = String(value ?? "").normalize("NFKC");
  const match = /(\d{4})\s*[年/.\-]\s*(\d{1,2})\s*[月/.\-]\s*(\d{1,2})/.exec(text);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function parseYenNumber(value) {
  const text = String(value ?? "").normalize("NFKC").replace(/,/g, "");
  const match = /(?:[¥￥]\s*)?(\d+)\s*円/.exec(text) || /(?:[¥￥]\s*)?(\d+)/.exec(text);
  if (!match) return null;
  const number = Number(match[1]);
  return Number.isFinite(number) ? number : null;
}

// ---------- 标题 / 分类 ----------

const TITLE_CATEGORY_RE =
  /^(ゲイDVD|インディーズアダルトDVD|インディーズ\s*レンタルアップDVD|レンタルアップDVD|アダルトDVD|ＡＶ)(?=\s|$|[（(])/u;

function categoryFromTitle(rawTitle) {
  const match = TITLE_CATEGORY_RE.exec(collapseWhitespace(rawTitle));
  return match ? match[1].replace(/\s+/g, "") : "";
}

function cleanSiteTitle(rawTitle) {
  let title = collapseWhitespace(rawTitle);
  for (let round = 0; round < 3; round += 1) {
    const next = title
      .replace(/^\s*【(?:アダルト|中古|新品|予約|限定|特典)[^】]*】\s*/u, "")
      .replace(/^\s*<(?:中古|新品|予約)>\s*/u, "")
      .replace(/^\s*(?:ゲイDVD|インディーズアダルトDVD|インディーズ\s*レンタルアップDVD|レンタルアップDVD|アダルトDVD)\s*/u, "")
      .trim();
    if (next === title) break;
    title = next;
  }
  title = title.replace(/\s*[（(]\s*[ＡA][ＶV]\s*[）)]\s*$/u, "").trim();
  return title;
}

function stripSiteSuffix(title) {
  return collapseWhitespace(title)
    .replace(/\s*[|｜]\s*(?:通販ショップの)?駿河屋\s*$/u, "")
    .replace(/^(?:通販ショップの)?駿河屋$/u, "")
    .trim();
}

function extractDetailRawTitle(html) {
  const h1 = /<h1\b[^>]*>([\s\S]*?)<\/h1>/i.exec(String(html ?? ""));
  if (h1) {
    const text = htmlToText(h1[1]);
    if (text) return text;
  }
  const og = metaContent(html, "og:title");
  if (og) {
    const text = stripSiteSuffix(og);
    if (text) return text;
  }
  const title = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(String(html ?? ""));
  return title ? stripSiteSuffix(htmlToText(title[1])) : "";
}

// ---------- 价格 / 状态 ----------

const PRICE_LABELS = [
  ["中古", "used"],
  ["新品", "new"],
  ["予約", "reserve"],
  ["マケプレ", "marketplace"],
];

// 搜索卡片与详情页通用的价格块解析：按 中古/新品/予約/マケプレ 分段，段内取最后一个金额。
function parsePriceBlock(text) {
  const normalized = collapseWhitespace(String(text ?? "").normalize("NFKC"));
  const result = {
    salePrice: null,
    condition: "",
    usedPrice: null,
    newPrice: null,
    reservePrice: null,
    marketplacePrice: null,
    listPrice: null,
  };
  if (!normalized) return result;
  const listMatch = /定価\s*[:：]?\s*[¥￥]?\s*([0-9][0-9,]*)\s*円/.exec(normalized);
  if (listMatch) result.listPrice = Number(listMatch[1].replace(/,/g, "")) || null;

  const positions = [];
  for (const [label, key] of PRICE_LABELS) {
    const index = normalized.indexOf(label);
    if (index >= 0) positions.push({ index, label, key });
  }
  positions.sort((a, b) => a.index - b.index);
  let first = null;
  for (let i = 0; i < positions.length; i += 1) {
    const start = positions[i].index + positions[i].label.length;
    const end = i + 1 < positions.length ? positions[i + 1].index : normalized.length;
    const segment = normalized.slice(start, end);
    const prices = [...segment.matchAll(/([0-9][0-9,]*)\s*円/g)]
      .map((m) => Number(m[1].replace(/,/g, "")))
      .filter((n) => Number.isFinite(n) && n > 0);
    if (!prices.length) continue;
    const price = prices[prices.length - 1];
    if (positions[i].key === "used") result.usedPrice = price;
    else if (positions[i].key === "new") result.newPrice = price;
    else if (positions[i].key === "reserve") result.reservePrice = price;
    else if (positions[i].key === "marketplace") result.marketplacePrice = price;
    if (!first) first = { label: positions[i].label, price };
  }
  if (first) {
    result.salePrice = first.price;
    result.condition = first.label === "予約" ? "予約" : first.label;
  } else if (!positions.length) {
    const fallback = /([0-9][0-9,]*)\s*円/.exec(normalized);
    if (fallback) result.salePrice = Number(fallback[1].replace(/,/g, "")) || null;
  }
  return result;
}

// 商品详情页主售价：优先取页面主价格块 .item_price；页面正文只在「商品詳細情報」「その他の状態」
// 「他のショップ」之前寻找，避免把规格表里的管理番号/定価或其他状态价格当成售价。
function extractDetailSaleInfo(html) {
  const priceBlock = firstBlockByClass(html, "item_price");
  if (priceBlock) {
    const blockInfo = parsePriceBlock(htmlToText(priceBlock));
    if (blockInfo.salePrice !== null) {
      return {
        salePrice: blockInfo.salePrice,
        condition: blockInfo.condition,
        priceText: htmlToText(priceBlock),
      };
    }
  }

  const text = htmlToText(html);
  const cut = text.search(/その他の状態を選ぶ|他のショップ|商品詳細情報/);
  const primaryText = cut >= 0 ? text.slice(0, cut) : text;
  const patterns = [
    /(中古|新品|予約)([\s\S]{0,160}?[0-9][0-9,]*\s*円)\s*[（(]\s*税(?:込|別)\s*[）)]/g,
    /(中古|新品|予約)([\s\S]{0,80}?[0-9][0-9,]*\s*円)/g,
  ];
  for (const pattern of patterns) {
    let match;
    while ((match = pattern.exec(primaryText)) !== null) {
      const whole = match[0];
      if (/管理番号|定価|発売日|メーカー|型番|JAN|買取|送料|手数料/.test(whole)) continue;
      const prices = [...match[2].matchAll(/([0-9][0-9,]*)\s*円/g)]
        .map((m) => Number(m[1].replace(/,/g, "")))
        .filter((n) => Number.isFinite(n) && n > 0);
      if (!prices.length) continue;
      return {
        salePrice: prices[prices.length - 1],
        condition: match[1] === "予約" ? "予約" : match[1],
        priceText: collapseWhitespace(whole),
      };
    }
  }
  return { salePrice: null, condition: "", priceText: "" };
}

function stockStatusFromText(text) {
  if (/品切れ中です|売り切れ|在庫切れ|在庫なし/.test(text)) return "out_of_stock";
  if (/カートに入れる|購入する|在庫あり|在庫有り|販売中/.test(text)) return "in_stock";
  return "unknown";
}

// ---------- 搜索页卡片 ----------

function extractSearchCards(html, baseUrl) {
  const works = [];
  const seen = new Set();
  for (const card of extractBlocks(html, "div", "item")) {
    let nameHtml = extractBlocks(card, "h3", "product-name")[0] || "";
    if (!nameHtml) {
      const titleBlock = firstBlockByClass(card, "title");
      const h3 = /<h3\b[^>]*>([\s\S]*?)<\/h3>/i.exec(titleBlock);
      if (h3) nameHtml = h3[1];
    }
    const rawTitle = htmlToText(nameHtml);
    if (!rawTitle) continue;

    let productId = "";
    const titleBlock = firstBlockByClass(card, "title");
    for (const anchor of [...extractAnchors(titleBlock), ...extractAnchors(card)]) {
      productId = productIdFromHref(anchor.href, baseUrl);
      if (productId) break;
    }
    if (!productId || seen.has(productId)) continue;
    seen.add(productId);

    const brandText = htmlToText(
      firstBlockByClass(card, "brand") || firstBlockByClass(card, "maker") || "",
    ).replace(/^\[|\]$/g, "");
    const dateText = htmlToText(firstBlockByClass(card, "release_date") || "");
    const priceBlock = firstBlockByClass(card, "item_price");
    const priceInfo = parsePriceBlock(htmlToText(priceBlock));
    const conditionText = htmlToText(firstBlockByClass(card, "condition") || "");
    const stockStatus = stockStatusFromText(conditionText || htmlToText(card));
    const photoBox = firstBlockByClass(card, "photo_box");
    const cardImage = firstImageFrom(photoBox, baseUrl, { preferPhoto: true }) || firstImageFrom(card, baseUrl, { preferPhoto: true });
    const titleCategory = categoryFromTitle(rawTitle);
    const ageRestricted =
      /<img\b[^>]*(?:src|class|alt)\s*=\s*["'][^"']*r18/i.test(card) ||
      /18禁|アダルト|ゲイDVD/.test(`${rawTitle} ${conditionText} ${brandText}`);
    const title = cleanSiteTitle(rawTitle);
    if (!title) continue;

    const raw = {
      productId,
      rawTitle,
      brand: brandText,
      priceText: htmlToText(priceBlock),
      salePrice: priceInfo.salePrice,
      condition: priceInfo.condition,
      usedPrice: priceInfo.usedPrice,
      newPrice: priceInfo.newPrice,
      reservePrice: priceInfo.reservePrice,
      marketplacePrice: priceInfo.marketplacePrice,
      listPrice: priceInfo.listPrice,
      releaseDate: parseDateText(dateText),
      cardStockStatus: stockStatus,
      category: titleCategory,
      ageRestricted,
      cardImage,
    };

    works.push({
      source: info.id,
      externalId: productId,
      sourceUrl: detailUrlFor(productId, baseUrl),
      code: "",
      title,
      originalTitle: rawTitle,
      plot: "",
      releaseDate: raw.releaseDate,
      runtime: null,
      studio: brandText,
      label: "",
      series: "",
      director: "",
      rating: null,
      coverUrl: cardImage,
      fanartUrl: "",
      sampleImages: [],
      actors: [],
      tags: titleCategory ? [titleCategory] : [],
      raw,
    });
  }
  return works;
}

// ---------- 详情页 ----------

function parseTablePairs(tableHtml) {
  const fields = {};
  const rowRe = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi;
  let rowMatch;
  while ((rowMatch = rowRe.exec(tableHtml)) !== null) {
    const cellRe = /<(th|td)\b[^>]*>([\s\S]*?)<\/\1>/gi;
    const cells = [];
    let cellMatch;
    while ((cellMatch = cellRe.exec(rowMatch[1])) !== null) {
      cells.push({ type: cellMatch[1].toLowerCase(), text: htmlToText(cellMatch[2]) });
    }
    let label = "";
    for (const cell of cells) {
      if (cell.type === "th") {
        label = cell.text.replace(/[:：]\s*$/u, "").trim();
      } else if (label) {
        if (cell.text && !(label in fields)) fields[label] = cell.text;
        label = "";
      }
    }
  }
  return fields;
}

function extractDetailFields(html) {
  let scope = extractBlocks(html, "table", "tbl_product_info")[0] || "";
  if (!scope) {
    const tables = extractBlocks(html, "table");
    scope = tables.find((table) => /管理番号|メーカー|型番|商品詳細情報/.test(htmlToText(table))) || "";
  }
  return scope ? parseTablePairs(scope) : {};
}

function firstField(fields, labels) {
  for (const label of labels) {
    if (fields[label]) return fields[label];
  }
  return "";
}

function cleanManagementNumber(value) {
  return String(value ?? "")
    .replace(/^\s*(?:中古|新品|予約)\s*[:：]\s*/u, "")
    .replace(/\s+/g, " ")
    .trim();
}

function parseDetailHtml(html, { productId, sourceUrl, baseUrl }) {
  const text = htmlToText(html);
  const rawTitle = extractDetailRawTitle(html);
  if (!rawTitle) throw new SurugayaError(`駿河屋 详情页无法识别标题：${productId}`, { url: sourceUrl });
  const title = cleanSiteTitle(rawTitle);
  if (!title) throw new SurugayaError(`駿河屋 商品标题为空：${productId}`, { url: sourceUrl });

  const fields = extractDetailFields(html);
  const maker = firstField(fields, ["メーカー", "ブランド", "販売会社", "発売元", "出版社"]);
  const label = firstField(fields, ["レーベル"]);
  const modelNumber = firstField(fields, ["型番", "品番", "型番・品番"]);
  const jan = firstField(fields, ["JANコード", "JAN", "JANコード(13桁)", "JANコード（13桁）"]);
  const categoryField = firstField(fields, ["カテゴリ", "ジャンル"]);
  const releaseDate = parseDateText(firstField(fields, ["発売日", "発売年月日", "配信開始日"]));
  const listPriceText = firstField(fields, ["定価", "希望小売価格"]);
  const listPrice = listPriceText ? parseYenNumber(listPriceText) : null;
  const managementNumber = cleanManagementNumber(firstField(fields, ["管理番号"]));
  const runtimeText = firstField(fields, ["収録時間", "再生時間"]);
  const runtimeMatch = /(\d{1,4})\s*分/.exec(String(runtimeText).normalize("NFKC"));
  const runtime = runtimeMatch ? Number(runtimeMatch[1]) || null : null;

  const titleCategory = categoryFromTitle(rawTitle);
  const category = categoryField || titleCategory;
  const tags = [];
  const addTag = (value) => {
    const tag = collapseWhitespace(value);
    if (tag && !tags.includes(tag)) tags.push(tag);
  };
  if (titleCategory) addTag(titleCategory);
  if (categoryField) {
    for (const part of categoryField.split(/\s*[≫>›/／]\s*/u)) {
      if (!/^(?:映像ソフト|ホーム|TOP)$/i.test(part)) addTag(part);
    }
  }
  const ageRestricted =
    /この商品は成人向け商品です|18歳以上|成人向け商品/.test(text) ||
    /18禁|アダルト|ゲイDVD/.test(`${rawTitle} ${categoryField}`);

  const saleInfo = extractDetailSaleInfo(html);
  const stockStatus = stockStatusFromText(text);

  let coverUrl = "";
  const ogImage = metaContent(html, "og:image");
  if (ogImage) coverUrl = bestImageUrl(ogImage, baseUrl);
  if (!coverUrl) {
    const itemImage = extractBlockById(html, "item_image");
    if (itemImage) coverUrl = firstImageFrom(itemImage, baseUrl, { preferPhoto: true });
  }
  if (!coverUrl) {
    for (const selector of ["item-image", "product-image"]) {
      const block = firstBlockByClass(html, selector);
      if (block) {
        coverUrl = firstImageFrom(block, baseUrl, { preferPhoto: true });
        if (coverUrl) break;
      }
    }
  }
  if (!coverUrl) {
    const photoBox = firstBlockByClass(html, "photo_box");
    if (photoBox) coverUrl = firstImageFrom(photoBox, baseUrl, { preferPhoto: true });
  }
  if (!coverUrl) {
    const ogAlt = firstImageFrom(html, baseUrl, { preferPhoto: true });
    if (ogAlt && /database\/photo\.php|cdn\.suruga-ya\.jp\/database\/pics/i.test(ogAlt)) coverUrl = ogAlt;
  }

  const code = modelNumber ? normalizeCode(modelNumber) : "";
  const raw = {
    productId,
    rawTitle,
    category,
    categoryPath: categoryField,
    ageRestricted,
    managementNumber,
    maker,
    label,
    modelNumber,
    jan: /^\d{8,14}$/.test(String(jan).replace(/[^0-9]/g, "")) ? String(jan).replace(/[^0-9]/g, "") : jan,
    releaseDate,
    listPriceText,
    listPrice,
    salePrice: saleInfo.salePrice,
    salePriceText: saleInfo.priceText,
    condition: saleInfo.condition,
    stockStatus,
    runtimeText,
    coverPhotoUrl: coverUrl,
    canonical: sourceUrl,
    fields,
  };

  return {
    source: info.id,
    externalId: productId,
    sourceUrl,
    code,
    title,
    originalTitle: rawTitle,
    plot: "",
    releaseDate,
    runtime,
    studio: maker,
    label,
    series: firstField(fields, ["シリーズ"]) || "",
    director: firstField(fields, ["監督", "監督・演出"]) || "",
    rating: null,
    coverUrl,
    fanartUrl: "",
    sampleImages: [],
    actors: [],
    tags,
    raw,
  };
}

// ---------- 错误页识别 ----------

function isNoHitPage(html) {
  return /検索結果は[０0]件です/.test(String(html ?? ""));
}

function isChallengeResponse(res) {
  const html = String(res?.html ?? "");
  const titleMatch = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  const title = titleMatch ? htmlToText(titleMatch[1]) : "";
  if (/Just a moment|Attention Required|Access Denied|しばらくお待ちください|確認中/i.test(title)) return true;
  if (/cf-mitigated\s*:\s*challenge/i.test(String(res?.cfMitigated ?? ""))) return true;
  if (
    (res?.status === 403 || res?.status === 429 || res?.status === 503) &&
    /Just a moment|challenge-platform|challenges\.cloudflare\.com|cf-chl/i.test(html)
  ) {
    return true;
  }
  return false;
}

function isAgeConfirmationPage(html) {
  const text = htmlToText(html);
  if (!/18歳以上|成人向け|年齢確認/.test(text)) return false;
  const hasProductSignals = /管理番号|商品詳細情報|型番|発売日|カートに入れる|品切れ中です|在庫あり/.test(text) ||
    /[（(]\s*税(?:込|別)\s*[）)]/.test(text);
  return !hasProductSignals;
}

function isNotFoundPage(html) {
  const text = htmlToText(html);
  return /お探しのページは見つかりません|ページが見つかりません|商品は見つかりません|該当する商品はありません/.test(text) ||
    /There(?:'|’|&#39;|&rsquo;|&apos;)s\s+Nothing\s+Here/i.test(String(html ?? ""));
}

function blockedError(status, url) {
  return new SurugayaError(
    `駿河屋 请求被人机校验拦截（Cloudflare HTTP ${status || 403} / Just a moment）；本适配器不绕过校验，请稍后重试或在可通过校验的网络环境中使用`,
    { status: status || 403, url, code: "BLOCKED" },
  );
}

function ageConfirmationError(what, url) {
  return new SurugayaError(
    `駿河屋 ${what}要求年龄确认：请确认已年满 18 岁并使用年龄确认 Cookie safe_search_option=3`,
    { url, code: "AGE_CONFIRMATION" },
  );
}

function httpError(res, url) {
  const detail = res.statusText ? ` ${res.statusText}` : "";
  return new SurugayaError(`駿河屋 请求失败：HTTP ${res.status}${detail}`, {
    status: res.status,
    url,
    code: "HTTP",
  });
}

// ---------- 引用解析 ----------

function parseDetailRef(ref, baseUrl) {
  let value = ref;
  if (value && typeof value === "object" && !(value instanceof URL)) {
    value = value.sourceUrl || value.externalId || value.id || value.url || "";
  }
  if (value instanceof URL) value = value.href;
  if (typeof value !== "string") throw new TypeError("駿河屋 需要商品编号或详情页 URL 字符串");
  const raw = value.trim();
  if (!raw) throw new Error("駿河屋 需要商品编号或详情页 URL");

  const looksLikeUrl = /^[a-z][a-z0-9+.-]*:/i.test(raw) || raw.startsWith("/") || raw.includes("/product/detail/");
  if (looksLikeUrl) {
    const url = safeUrl(raw, baseUrl);
    if (!url) throw new Error(`无效的 駿河屋 详情页 URL：${raw}`);
    if (!supportsUrl(url.href)) {
      throw new Error("仅支持 www.suruga-ya.jp / suruga-ya.jp 域名的 駿河屋 详情页 URL");
    }
    const path = url.pathname.replace(/\/+$/, "");
    const match = DETAIL_PATH_RE.exec(path);
    if (!match) throw new Error("仅支持 /product/detail/<商品编号> 形式的 駿河屋 详情页 URL");
    const productId = match[1];
    return { productId, sourceUrl: detailUrlFor(productId, baseUrl) };
  }

  if (!PRODUCT_ID_RE.test(raw)) throw new Error(`无效的 駿河屋 商品编号：${raw}`);
  return { productId: raw, sourceUrl: detailUrlFor(raw, baseUrl) };
}

export function supportsUrl(url) {
  if (typeof url !== "string" && !(url instanceof URL)) return false;
  const parsed = safeUrl(String(url).trim(), undefined);
  if (!parsed || (parsed.protocol !== "http:" && parsed.protocol !== "https:")) return false;
  if (parsed.username || parsed.password) return false;
  return ALLOWED_HOSTS.has(parsed.hostname.toLowerCase());
}

// ---------- 排序 ----------

function relevanceScore(work, query) {
  const q = fold(query);
  const qCompact = compact(query);
  if (!qCompact) return 0;
  let score = 0;

  const code = work.code || "";
  const qCode = extractQueryCode(query);
  if (qCode) {
    const qKeys = codeMatchKeys(qCode);
    const joined = workCodeKeys(work).keys;
    if (qKeys.some((key) => joined.has(key))) score += 2000;
    else if (code && compact(qCode) && compact(code).startsWith(compact(qCode))) score += 400;
  } else if (code && isCodePrefixQuery(query)) {
    const codeCompact = compact(code);
    if (codeCompact.startsWith(qCompact)) score += 600;
  }

  const targets = [work.title, work.originalTitle, work.raw?.rawTitle, work.raw?.category]
    .filter(Boolean)
    .map(compact);
  if (targets.some((target) => target === qCompact || target.includes(qCompact))) {
    score += 700;
  } else {
    const tokens = q.split(/\s+/).map(compact).filter(Boolean);
    if (tokens.length > 1) {
      const matched = tokens.filter((token) => targets.some((target) => target.includes(token))).length;
      if (matched === tokens.length) score += 500;
      else if (matched > 0 && matched / tokens.length >= 0.6) score += 200;
    }
  }

  const studio = compact(work.studio);
  if (studio && (studio === qCompact || (qCompact.length >= 2 && studio.includes(qCompact)))) score += 100;
  return score;
}

function rankWorks(works, query) {
  return works
    .map((work, index) => ({ work, index, score: relevanceScore(work, query) }))
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map((entry) => entry.work);
}

function cloneWork(work) {
  return structuredClone(work);
}

function normalizeLimit(value) {
  if (value === undefined) return DEFAULT_LIMIT;
  const number = Number(value);
  if (Number.isNaN(number)) return DEFAULT_LIMIT;
  if (number <= 0) return 0;
  if (!Number.isFinite(number)) return MAX_RESULTS;
  return Math.min(MAX_RESULTS, Math.floor(number));
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function headerValue(headers, name) {
  if (!headers) return "";
  const lower = name.toLowerCase();
  if (typeof headers.get === "function") return headers.get(name) ?? "";
  if (Array.isArray(headers)) {
    const hit = headers.find(([key]) => String(key).toLowerCase() === lower);
    return hit ? String(hit[1]) : "";
  }
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === lower) return Array.isArray(value) ? value.join(", ") : String(value ?? "");
  }
  return "";
}

// 详情成功后，用搜索卡片补详情页缺少的字段（价格、发行日、品牌、分类），不覆盖详情值。
function mergeSummary(detail, summary) {
  const work = cloneWork(detail);
  const raw = work.raw;
  const sraw = summary.raw || {};
  if (!work.releaseDate && summary.releaseDate) work.releaseDate = summary.releaseDate;
  if (!work.studio && summary.studio) work.studio = summary.studio;
  if (!work.coverUrl && summary.coverUrl) work.coverUrl = summary.coverUrl;
  if (!work.code && summary.code) work.code = summary.code;
  if (raw.salePrice === null || raw.salePrice === undefined) {
    if (sraw.salePrice !== null && sraw.salePrice !== undefined) {
      raw.salePrice = sraw.salePrice;
      raw.salePriceText = sraw.priceText || raw.salePriceText || "";
      raw.condition = raw.condition || sraw.condition || "";
      raw.mergedPriceFromSummary = true;
    }
  }
  if (!raw.releaseDate && sraw.releaseDate) raw.releaseDate = sraw.releaseDate;
  if (!raw.category && sraw.category) raw.category = sraw.category;
  if (!raw.ageRestricted && sraw.ageRestricted) raw.ageRestricted = true;
  if (!work.tags.length) {
    const tags = [];
    for (const tag of [raw.category, sraw.category]) {
      if (tag && !tags.includes(tag)) tags.push(tag);
    }
    work.tags = tags;
  }
  return work;
}

export function createProvider(options = {}) {
  const opts = options && typeof options === "object" ? options : {};
  const baseUrl = normalizeBaseUrl(opts.baseUrl);
  const delayMs = opts.delayMs === undefined ? DEFAULT_DELAY_MS : Number(opts.delayMs);
  if (!Number.isFinite(delayMs) || delayMs < 0) throw new RangeError("駿河屋 的 delayMs 必须是非负数字");
  const timeoutMs = opts.timeoutMs === undefined ? DEFAULT_TIMEOUT_MS : Number(opts.timeoutMs);
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) throw new RangeError("駿河屋 的 timeoutMs 必须是正数");
  const fetchImpl = opts.fetchImpl === undefined ? globalThis.fetch : opts.fetchImpl;
  if (typeof fetchImpl !== "function") throw new TypeError("駿河屋 需要可用的 fetchImpl");
  const userAgent = opts.userAgent === undefined || opts.userAgent === null ? DEFAULT_USER_AGENT : String(opts.userAgent);
  const ageConfirmed = opts.ageConfirmed !== false;
  const cache =
    opts.cache && typeof opts.cache.get === "function" && typeof opts.cache.set === "function" ? opts.cache : new Map();

  let queue = Promise.resolve();
  let lastFinishedAt = null;
  const cacheKey = (kind, id) => `surugaya:${baseUrl}:${kind}:${id}`;

  function buildHeaders() {
    const headers = {
      "User-Agent": userAgent,
      Accept:
        "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8,application/signed-exchange;v=b3;q=0.7",
      "Accept-Language": "ja,en;q=0.8",
      "Upgrade-Insecure-Requests": "1",
      "Sec-Fetch-Dest": "document",
      "Sec-Fetch-Mode": "navigate",
      "Sec-Fetch-Site": "none",
      "Sec-Fetch-User": "?1",
    };
    if (ageConfirmed) headers.Cookie = AGE_CONFIRM_COOKIE;
    return headers;
  }

  async function request(url) {
    const run = queue.then(async () => {
      if (lastFinishedAt !== null) {
        const remaining = delayMs - (performance.now() - lastFinishedAt);
        if (remaining > 0) await sleep(remaining);
      }
      try {
        const response = await fetchImpl(url, {
          method: "GET",
          headers: buildHeaders(),
          redirect: "follow",
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (!response || typeof response.text !== "function") {
          throw new SurugayaError("駿河屋 请求失败：响应无效", { url });
        }
        const html = await response.text();
        return {
          html,
          status: response.status,
          statusText: response.statusText || "",
          ok: response.ok !== false && (typeof response.status !== "number" || (response.status >= 200 && response.status < 300)),
          url: response.url || url,
          cfMitigated: headerValue(response.headers, "cf-mitigated"),
        };
      } catch (error) {
        if (error instanceof SurugayaError) throw error;
        throw new SurugayaError(`駿河屋 请求失败：${error && error.message ? error.message : String(error)}`, {
          url,
          cause: error,
        });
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

  async function loadSearchSummaries(keyword) {
    const key = cacheKey("search", keyword);
    const cached = cache.get(key);
    if (Array.isArray(cached)) return cached;
    const url = searchUrlFor(keyword, baseUrl);
    const res = await request(url);
    if (isChallengeResponse(res)) throw blockedError(res.status, url);
    if (res.status === 404) {
      if (isNoHitPage(res.html)) {
        cache.set(key, []);
        return [];
      }
      throw httpError(res, url);
    }
    if (!res.ok) throw httpError(res, url);
    const summaries = extractSearchCards(res.html, baseUrl);
    if (!summaries.length) {
      if (isNoHitPage(res.html)) {
        cache.set(key, []);
        return [];
      }
      if (isAgeConfirmationPage(res.html)) throw ageConfirmationError("搜索页", url);
      throw new SurugayaError("駿河屋 搜索页未解析到商品（页面结构可能变化或请求被拦截）", {
        status: res.status,
        url,
        code: "PARSE",
      });
    }
    cache.set(key, summaries);
    return summaries;
  }

  async function loadDetail(productId) {
    const key = cacheKey("detail", productId);
    const cached = cache.get(key);
    if (cached) return cached;
    const url = detailUrlFor(productId, baseUrl);
    const res = await request(url);
    if (isChallengeResponse(res)) throw blockedError(res.status, url);
    if (res.status === 404) throw new SurugayaError(`駿河屋 未找到商品：${productId}`, { status: 404, url });
    if (!res.ok) throw httpError(res, url);
    if (isNotFoundPage(res.html)) {
      throw new SurugayaError(`駿河屋 未找到商品：${productId}`, { status: res.status, url });
    }
    if (isAgeConfirmationPage(res.html)) throw ageConfirmationError("商品页", url);
    const work = parseDetailHtml(res.html, { productId, sourceUrl: url, baseUrl });
    cache.set(key, work);
    return work;
  }

  async function fetchDetail(ref) {
    const target = parseDetailRef(ref, baseUrl);
    return cloneWork(await loadDetail(target.productId));
  }

  async function search(query, searchOptions = {}) {
    const keyword = collapseWhitespace(query === undefined || query === null ? "" : String(query));
    const max = normalizeLimit(searchOptions && searchOptions.limit !== undefined ? searchOptions.limit : DEFAULT_LIMIT);
    if (!keyword || max === 0) return [];

    const summaries = await loadSearchSummaries(keyword);
    if (!summaries.length) return [];

    const codeQuery = extractQueryCode(keyword);
    const tokenized = summaries.map((summary, index) => ({ summary, index, score: relevanceScore(summary, keyword) }));
    const matched = tokenized
      .filter((entry) => entry.score > 0)
      .sort((a, b) => b.score - a.score || a.index - b.index)
      .map((entry) => entry.summary);

    let candidates;
    if (codeQuery || isCodePrefixQuery(keyword)) {
      // 型番搜索时卡片标题通常不含番号，必须看详情页的「型番」才能确认；取搜索页原始顺序的前几条。
      candidates = summaries.slice(0, Math.min(summaries.length, Math.max(max, MIN_DETAIL_FETCH)));
    } else if (matched.length) {
      candidates = matched.slice(0, max);
    } else {
      return [];
    }

    const works = [];
    for (const summary of candidates) {
      try {
        works.push(mergeSummary(await loadDetail(summary.externalId), summary));
      } catch (error) {
        const fallback = cloneWork(summary);
        fallback.raw.detailError = String(error && error.message ? error.message : error);
        works.push(fallback);
      }
    }

    const scored = works
      .map((work, index) => ({ work, index, score: relevanceScore(work, keyword) }))
      .filter((entry) => entry.score > 0)
      .sort((a, b) => b.score - a.score || a.index - b.index);
    return scored.slice(0, max).map((entry) => cloneWork(entry.work));
  }

  return { info, supportsUrl, search, fetchDetail };
}
