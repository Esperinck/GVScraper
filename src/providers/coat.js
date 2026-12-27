// COAT 官网（CLUB CK）适配器。仅使用 Node 内置能力。
//
// 站点实况（2026-12 探测）：
// - http://www.coat.co.jp/ 首页公开（约 95KB），HTTPS 证书已过期，不能用 https。
// - /products/list.php、/products/detail.php 等商品页 302 到
//   https://www.coat.co.jp/mypage/login.php（CLUB CK 会员限定）。
// - 仍公开的页面：首页、公告列表 /wppost/plg_WpPost_post.php（内含大量
//   「番号 + 标题 + 详情链接」）、单条公告、登录页。
// 因此 search/fetchDetail 先尝试真实商品路由；遇到登录墙时回退到公开首页
// 与公告页里能确认的作品线索，只返回公开可见字段。

export const info = Object.freeze({
  id: "coat_official",
  name: "COAT 官方（CLUB CK）",
  homepage: "http://www.coat.co.jp/",
  description:
    "COAT / COAT WEST / KURATATSU 官方网站（CLUB CK）。公开首页与公告页可按番号/标题检索近期作品；商品列表与详情当前为会员限定，匿名访问时回退到公开页面并只填充可确认字段。HTTPS 证书异常，默认使用 HTTP。",
  mode: "按需查询",
  kind: "official",
  hosts: Object.freeze(["www.coat.co.jp", "coat.co.jp"]),
  codePrefixes: Object.freeze([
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
  ]),
  titleKeywords: Object.freeze(["COAT", "COAT WEST", "KURATATSU", "CLUB CK"]),
});

const DEFAULT_BASE_URL = "http://www.coat.co.jp";
const DEFAULT_DELAY_MS = 900;
const DEFAULT_TIMEOUT_MS = 30000;
const DEFAULT_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const ALLOWED_HOSTS = new Set(info.hosts);

const ROUTE = Object.freeze({
  home: "/",
  search: "/products/list.php",
  detail: "/products/detail.php",
  news: "/wppost/plg_WpPost_post.php",
});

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
  return String(value ?? "").replace(/[\s\u3000]+/g, " ").trim();
}

function htmlToText(fragment) {
  const withoutComments = String(fragment ?? "").replace(/<!--[\s\S]*?-->/g, " ");
  return collapseWhitespace(decodeEntities(withoutComments.replace(/<[^>]*>/g, " ")));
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
  if (!url) return "";
  return url.protocol === "http:" || url.protocol === "https:" ? url.href : "";
}

function pushUnique(list, value) {
  const text = collapseWhitespace(value);
  if (text && !list.includes(text)) list.push(text);
  return list;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** 归一化 COAT 番号：大写、去掉空白与常见销售后缀。 */
export function normalizeCode(value) {
  let code = String(value ?? "").trim().toUpperCase().replace(/[\s\u3000]+/g, "");
  code = code.replace(/[-_](?:DVD|BD|BLU-?RAY|DL|DOWNLOAD)$/i, "");
  return code;
}

function codeKey(value) {
  return normalizeCode(value).replace(/[^A-Z0-9]/g, "");
}

// COAT 番号：ABCDV123、KUCTDV-202、COME00050、COPGBSD3E、COOSREB02 等。
function looksLikeCoatCode(value) {
  const key = codeKey(value);
  if (key.length < 5 || key.length > 24 || !/\d/.test(key)) return false;
  if (/^[A-Z]{2,6}DV\d{1,5}$/.test(key)) return true;
  if (/^COME\d{2,5}$/.test(key)) return true;
  if (/^COPGBSD[A-Z0-9]{1,4}$/.test(key)) return true;
  if (/^COOS[A-Z]{2,4}\d{1,3}$/.test(key)) return true;
  return false;
}

function normaliseBaseUrl(value) {
  const raw = value === undefined || value === null || String(value).trim() === "" ? DEFAULT_BASE_URL : String(value).trim();
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("COAT 的 baseUrl 不是有效 URL");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("COAT 的 baseUrl 仅支持 http/https");
  }
  url.hash = "";
  url.search = "";
  return url.href.replace(/\/+$/, "");
}

function detailUrlFor(productId, baseUrl) {
  const url = new URL(ROUTE.detail, baseUrl);
  url.searchParams.set("product_id", String(productId));
  return url.href;
}

function searchUrlFor(keyword, transactionId, baseUrl) {
  const url = new URL(ROUTE.search, baseUrl);
  url.searchParams.set("mode", "search");
  url.searchParams.set("name", keyword);
  if (transactionId) url.searchParams.set("transactionid", transactionId);
  return url.href;
}

function newsUrlFor(baseUrl) {
  return new URL(ROUTE.news, baseUrl).href;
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
  return {
    ...work,
    sampleImages: [...(work.sampleImages || [])],
    actors: (work.actors || []).map((actor) => ({ ...actor })),
    tags: [...(work.tags || [])],
    raw: work.raw && typeof work.raw === "object" ? { ...work.raw } : {},
  };
}

function isLoginRedirect(location) {
  return /\/mypage\/login\.php/i.test(String(location || ""));
}

function looksLikeLoginPage(html) {
  const text = String(html ?? "");
  return (
    /id\s*=\s*["'](?:login_mypage|undercolumn_login)["']/i.test(text) ||
    /name\s*=\s*["']login_email["']/i.test(text) ||
    /このサイトは「CLUB CK 会員」専用サイトです/.test(text)
  );
}

function productIdFromHref(href, baseUrl) {
  const url = safeUrl(href, baseUrl);
  if (!url) return "";
  if (!/\/products\/detail\.php$/i.test(url.pathname)) return "";
  const id = String(url.searchParams.get("product_id") ?? "").trim();
  return /^\d{1,9}$/.test(id) ? id : "";
}

function parseLeadingCode(label) {
  const text = collapseWhitespace(label);
  const match = /^([A-Za-z][A-Za-z0-9]*(?:-[A-Za-z0-9]+)?)[\s\u3000]+([\s\S]+)$/.exec(text);
  if (match && looksLikeCoatCode(match[1])) {
    return { code: normalizeCode(match[1]), title: collapseWhitespace(match[2]) };
  }
  return { code: "", title: text };
}

function codeFromImageUrl(value, baseUrl) {
  const url = safeUrl(value, baseUrl);
  if (!url) return "";
  const file = decodeURIComponent(url.pathname.split("/").pop() || "");
  let stem = file.replace(/\.[a-z0-9]+$/i, "");
  if (/h$/i.test(stem) && looksLikeCoatCode(stem.slice(0, -1))) stem = stem.slice(0, -1);
  return looksLikeCoatCode(stem) ? normalizeCode(stem) : "";
}

function mergeInto(target, incoming) {
  if (!target.code && incoming.code) target.code = incoming.code;
  if (incoming.title) {
    const truncated = /\.\.$/.test(target.title);
    if (!target.title || truncated || incoming.title.length > target.title.length) {
      target.title = incoming.title;
      target.originalTitle = incoming.title;
    }
  }
  if (incoming.coverUrl) {
    // 首页还混有宣传横幅（/user_data/pickup/…）；商品卡片的 /upload/save_image/ 才是正式封面。
    const incomingIsProductImage = /\/upload\/save_image\//i.test(incoming.coverUrl);
    const targetIsProductImage = /\/upload\/save_image\//i.test(target.coverUrl);
    if (!target.coverUrl || (incomingIsProductImage && !targetIsProductImage)) target.coverUrl = incoming.coverUrl;
  }
  if (!target.sourceUrl && incoming.sourceUrl) target.sourceUrl = incoming.sourceUrl;
  if (!target.plot && incoming.plot) target.plot = incoming.plot;
  if (!target.releaseDate && incoming.releaseDate) target.releaseDate = incoming.releaseDate;
  if (!target.runtime && incoming.runtime) target.runtime = incoming.runtime;
  if (!target.studio && incoming.studio) target.studio = incoming.studio;
  if (!target.label && incoming.label) target.label = incoming.label;
  if (!target.series && incoming.series) target.series = incoming.series;
  for (const value of incoming.sampleImages || []) pushUnique(target.sampleImages, value);
  for (const actor of incoming.actors || []) {
    if (actor && actor.name && !target.actors.some((item) => item.name === actor.name)) target.actors.push({ ...actor });
  }
  for (const tag of incoming.tags || []) pushUnique(target.tags, tag);
  if (incoming.raw && typeof incoming.raw === "object") {
    target.raw = { ...target.raw, ...incoming.raw, listing: mergeListing(target.raw.listing, incoming.raw.listing) };
  }
  return target;
}

function mergeListing(a, b) {
  const parts = new Set();
  for (const value of [a, b]) {
    for (const part of String(value || "").split("+")) {
      if (part) parts.add(part);
    }
  }
  return [...parts].join("+");
}

function homeCards(html, baseUrl) {
  const works = [];
  const byId = new Map();
  for (const anchor of extractAnchors(html)) {
    const productId = productIdFromHref(anchor.href, baseUrl);
    if (!productId) continue;
    const image = /<img\b([^>]*)>/i.exec(anchor.html);
    const imgAttrs = image ? image[1] : "";
    const alt = collapseWhitespace(getAttribute(imgAttrs, "alt"));
    const h3 = /<h3\b[^>]*>([\s\S]*?)<\/h3>/i.exec(anchor.html);
    const h3Text = h3 ? htmlToText(h3[1]) : "";
    let title = h3Text || alt;
    if (alt && (!title || /\.\.$/.test(title) || alt.length > title.length)) title = alt;
    const src = getAttribute(imgAttrs, "src") || getAttribute(imgAttrs, "data-src") || getAttribute(imgAttrs, "data-original");
    const coverUrl = resolveHttpUrl(src, baseUrl);
    const code = codeFromImageUrl(src, baseUrl) || parseLeadingCode(title).code;
    if (!title && !code) continue;

    const work = baseWork({
      externalId: productId,
      sourceUrl: detailUrlFor(productId, baseUrl),
      code,
      title: title || code,
      originalTitle: title || code,
      coverUrl,
      raw: { productId, listing: "homepage" },
    });
    const existing = byId.get(productId);
    if (existing) mergeInto(existing, work);
    else {
      byId.set(productId, work);
      works.push(work);
    }
  }
  return works;
}

function newsWorks(html, baseUrl) {
  const works = [];
  const byId = new Map();
  for (const anchor of extractAnchors(html)) {
    const productId = productIdFromHref(anchor.href, baseUrl);
    if (!productId) continue;
    const label = collapseWhitespace(anchor.text);
    if (!label || label.length > 200) continue;
    const { code, title } = parseLeadingCode(label);
    // 公告页里还有「こちら」「販売終了対象…」等非作品链接，只收带番号或像标题的条目。
    if (!code && title.length < 8) continue;
    const resolved = title || code;
    const work = baseWork({
      externalId: productId,
      sourceUrl: detailUrlFor(productId, baseUrl),
      code,
      title: resolved,
      originalTitle: resolved,
      raw: { productId, listing: "news" },
    });
    const existing = byId.get(productId);
    if (existing) mergeInto(existing, work);
    else {
      byId.set(productId, work);
      works.push(work);
    }
  }
  return works;
}

function listItems(html, baseUrl) {
  const works = [];
  const byId = new Map();
  for (const anchor of extractAnchors(html)) {
    const productId = productIdFromHref(anchor.href, baseUrl);
    if (!productId) continue;
    const image = /<img\b([^>]*)>/i.exec(anchor.html);
    const imgAttrs = image ? image[1] : "";
    const alt = collapseWhitespace(getAttribute(imgAttrs, "alt"));
    const src = getAttribute(imgAttrs, "src") || getAttribute(imgAttrs, "data-src");
    const title = htmlToText(anchor.html.replace(/<img\b[^>]*>/gi, " ")) || alt;
    const parsed = parseLeadingCode(title);
    const code = parsed.code || codeFromImageUrl(src, baseUrl);
    const resolved = parsed.title || alt || code;
    if (!resolved) continue;
    const work = baseWork({
      externalId: productId,
      sourceUrl: detailUrlFor(productId, baseUrl),
      code,
      title: resolved,
      originalTitle: resolved,
      coverUrl: resolveHttpUrl(src, baseUrl),
      raw: { productId, listing: "search" },
    });
    if (!byId.has(productId)) {
      byId.set(productId, work);
      works.push(work);
    }
  }
  return works;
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
  const qKey = codeKey(query);
  const wKey = codeKey(work.code);
  const title = fold(work.title);
  const titleCompact = compact(work.title);
  let score = 0;

  if (wKey && qKey) {
    if (wKey === qKey) score += 1400;
    else if (qKey.length >= 4 && wKey.startsWith(qKey)) score += 850;
    else if (qKey.length >= 5 && wKey.includes(qKey)) score += 420;
  }
  if (title) {
    if (title === q || (titleCompact && titleCompact === qCompact)) score += 1000;
    else if (title.startsWith(q) || (qCompact && titleCompact.startsWith(qCompact))) score += 720;
    else if (title.includes(q) || (qCompact && titleCompact.includes(qCompact))) score += 520;
  }
  const tokens = q.split(/\s+/).filter((token) => compact(token));
  if (tokens.length > 1) {
    for (const token of tokens) {
      const tokenCompact = compact(token);
      if (!tokenCompact || tokenCompact === qCompact) continue;
      if (wKey === codeKey(token)) score += 160;
      else if (title.includes(token) || titleCompact.includes(tokenCompact)) score += 120;
    }
  }
  return score;
}

function rankWorks(works, query, limit) {
  const ranked = works
    .map((work, index) => ({ work, index, score: relevanceScore(work, query) }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map((entry) => entry.work);
  return limit === undefined || limit === null ? ranked : ranked.slice(0, limit);
}

function parseDateText(fragment) {
  const text = htmlToText(fragment).normalize("NFKC").replace(/^[\s:：]+/, "").replace(/\s+/g, "");
  const match = /(\d{4})[\/\-.年](\d{1,2})[\/\-.月](\d{1,2})日?/.exec(text);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function extractFieldPairs(html) {
  const pairs = [];
  let match;
  const dtRe = /<dt\b[^>]*>([\s\S]*?)<\/dt>\s*<dd\b[^>]*>([\s\S]*?)<\/dd>/gi;
  while ((match = dtRe.exec(html)) !== null) {
    pairs.push({ name: htmlToText(match[1]).replace(/\s+/g, ""), html: match[2] });
  }
  const trRe = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi;
  while ((match = trRe.exec(html)) !== null) {
    const cell = /<th\b[^>]*>([\s\S]*?)<\/th>\s*<td\b[^>]*>([\s\S]*?)<\/td>/i.exec(match[1]);
    if (cell) pairs.push({ name: htmlToText(cell[1]).replace(/\s+/g, ""), html: cell[2] });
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

function htmlToParagraphs(fragment) {
  let text = String(fragment ?? "").replace(/<!--[\s\S]*?-->/g, "");
  text = text.replace(/<br\b[^>]*>/gi, "\n").replace(/<\/(?:p|div|li)>/gi, "\n").replace(/<[^>]*>/g, "");
  text = decodeEntities(text).replace(/\u00a0/g, " ");
  const lines = text.split(/\r?\n/).map((line) => line.replace(/[ \t\f\v\u3000]+/g, " ").trim());
  while (lines.length && !lines[0]) lines.shift();
  while (lines.length && !lines[lines.length - 1]) lines.pop();
  return lines.join("\n").replace(/\n{3,}/g, "\n\n");
}

function anchorsFromField(fragment, baseUrl, matcher) {
  const names = [];
  for (const anchor of extractAnchors(fragment)) {
    const url = safeUrl(anchor.href, baseUrl);
    if (!url || !matcher(url)) continue;
    if (anchor.text) pushUnique(names, anchor.text);
  }
  return names;
}

function splitList(fragment) {
  return htmlToText(fragment)
    .split(/[、,，\/／]+/)
    .map((part) => part.trim())
    .filter(Boolean);
}

function extractDetailTitle(html) {
  const og = /<meta\b[^>]*(?:property|name)\s*=\s*["']og:title["'][^>]*content\s*=\s*["']([^"']+)["']/i.exec(html);
  const ogTitle = og ? collapseWhitespace(decodeEntities(og[1])) : "";
  if (ogTitle) return ogTitle.replace(/\s*[｜|]\s*CLUB CK.*$/i, "").trim();
  const area = /<h2\b[^>]*class\s*=\s*["'][^"']*\btitle\b[^"']*["'][^>]*>([\s\S]*?)<\/h2>/i.exec(html);
  if (area) {
    const text = htmlToText(area[1]);
    if (text && !/^(?:商品詳細|MYページ|ログイン|エラー)/.test(text)) return text;
  }
  const titleTag = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  if (titleTag) {
    const text = htmlToText(titleTag[1]).split(/\s*[｜|]\s*/)[0].trim();
    if (text) return text;
  }
  return "";
}

function extractDetailGallery(html, baseUrl, code) {
  const area =
    /<div\b[^>]*id\s*=\s*["'](?:undercolumn_product_detail|product_detail)["'][^>]*>([\s\S]*?)<\/div>\s*<\/div>/i.exec(html);
  const scoped = area ? area[1] : html;
  const coverCandidates = [];
  const og = /<meta\b[^>]*(?:property|name)\s*=\s*["']og:image["'][^>]*content\s*=\s*["']([^"']+)["']/i.exec(html);
  if (og) coverCandidates.push(resolveHttpUrl(decodeEntities(og[1]), baseUrl));
  const imageBlock = /<div\b[^>]*class\s*=\s*["'][^"']*\b(?:productImage|product_img|item_photo)\b[^"']*["'][^>]*>([\s\S]*?)<\/div>/i.exec(scoped);
  if (imageBlock) {
    const img = /<img\b([^>]*)>/i.exec(imageBlock[1]);
    if (img) {
      const src = getAttribute(img[1], "src") || getAttribute(img[1], "data-src");
      coverCandidates.push(resolveHttpUrl(src, baseUrl));
    }
  }
  const coverUrl = coverCandidates.filter(Boolean)[0] || "";
  const sampleImages = [];
  for (const anchor of extractAnchors(scoped)) {
    const url = resolveHttpUrl(anchor.href, baseUrl);
    if (!url || url === coverUrl) continue;
    if (/\/(?:upload\/save_image|upload\/[a-z_]*image)\//i.test(url) || /\.(?:jpe?g|png|webp)(?:$|\?)/i.test(url)) {
      pushUnique(sampleImages, url);
    }
  }
  if (!coverUrl && code) {
    const fromCode = sampleImages.find((url) => url.includes(code));
    if (fromCode) return { coverUrl: fromCode, sampleImages: sampleImages.filter((url) => url !== fromCode) };
  }
  return { coverUrl, sampleImages };
}

function parseDetailHtml(html, productId, baseUrl) {
  const pairs = extractFieldPairs(html);
  const rawTitle = extractDetailTitle(html);
  if (!rawTitle) return null;
  const parsed = parseLeadingCode(rawTitle);
  const title = parsed.title || rawTitle;
  const codeField = htmlToText(findField(pairs, ["品番", "商品番号", "型番", "作品番号"]));
  const gallery = extractDetailGallery(html, baseUrl, "");
  let code = looksLikeCoatCode(codeField) ? normalizeCode(codeField) : "";
  if (!code) {
    // 从详情页主图文件名推断，例如 /upload/save_image/COCODV751.jpg。
    for (const url of [gallery.coverUrl, ...gallery.sampleImages]) {
      const candidate = codeFromImageUrl(url, baseUrl);
      if (candidate) {
        code = candidate;
        break;
      }
    }
  }

  const actorField = findField(pairs, ["出演モデル", "出演", "モデル"]);
  const actors = anchorsFromField(actorField, baseUrl, (url) => /\/user_data\/model|\/model\/|model_id=|\/user_data\/model\.php/i.test(url.href));
  if (!actors.length && actorField) {
    for (const name of splitList(actorField)) pushUnique(actors, name);
  }

  const seriesField = findField(pairs, ["シリーズ"]);
  const seriesAnchors = anchorsFromField(seriesField, baseUrl, (url) => /series/i.test(url.href));
  const series = seriesAnchors[0] || htmlToText(seriesField).replace(/^[\s:：]+/, "");

  const tagField = findField(pairs, ["ジャンル", "タグ", "カテゴリ"]);
  const tags = [];
  for (const anchor of extractAnchors(tagField)) {
    const url = safeUrl(anchor.href, baseUrl);
    if (url && /genre|tag|category|search/i.test(url.href) && anchor.text) pushUnique(tags, anchor.text);
  }
  if (!tags.length && tagField) for (const tag of splitList(tagField)) pushUnique(tags, tag);

  const plotField = findField(pairs, ["商品説明", "商品詳細", "説明", "コメント"]);
  let plot = plotField ? htmlToParagraphs(plotField) : "";
  if (!plot) {
    const comment = /<p\b[^>]*class\s*=\s*["'][^"']*\b(?:comment|product_comment|deitail_txt)\b[^"']*["'][^>]*>([\s\S]*?)<\/p>/i.exec(html);
    if (comment) plot = htmlToParagraphs(comment[1]);
  }

  const dateField = findField(pairs, ["発売日"]);
  const releaseDate = dateField ? parseDateText(dateField) : null;
  const runtimeField = findField(pairs, ["収録時間"]);
  const runtimeMatch = /(\d+)\s*分/.exec(htmlToText(runtimeField));
  const runtime = runtimeMatch ? Number(runtimeMatch[1]) || null : null;
  const studio = htmlToText(findField(pairs, ["メーカー", "ブランド"]));
  const label = htmlToText(findField(pairs, ["レーベル"]));

  const coverUrl = gallery.coverUrl;
  return baseWork({
    externalId: String(productId),
    sourceUrl: detailUrlFor(productId, baseUrl),
    code: code || parsed.code,
    title,
    originalTitle: rawTitle,
    plot,
    releaseDate,
    runtime,
    studio,
    label,
    series,
    coverUrl,
    fanartUrl: gallery.sampleImages[0] || "",
    sampleImages: gallery.sampleImages,
    actors: actors.map((name) => ({ name })),
    tags,
    raw: { productId, listing: "detail" },
  });
}

function normalizeLimit(value) {
  if (value === undefined) return 8;
  const number = Number(value);
  if (Number.isNaN(number) || number <= 0) return 0;
  return Number.isFinite(number) ? Math.floor(number) : Number.MAX_SAFE_INTEGER;
}

export function supportsUrl(url) {
  if (typeof url !== "string" && !(url instanceof URL)) return false;
  const parsed = safeUrl(String(url).trim(), undefined);
  if (!parsed || (parsed.protocol !== "http:" && parsed.protocol !== "https:")) return false;
  if (parsed.username || parsed.password) return false;
  return ALLOWED_HOSTS.has(parsed.hostname.toLowerCase());
}

function parseRef(ref, baseUrl) {
  if (typeof ref === "number" && Number.isInteger(ref) && ref > 0) return { productId: String(ref) };
  if (typeof ref !== "string") throw new TypeError("COAT 需要商品编号、番号或详情页 URL 字符串");
  const value = ref.trim();
  if (!value) throw new Error("COAT 需要商品编号、番号或详情页 URL");

  const prefixed = value.replace(/^coat:/i, "").trim();
  if (prefixed !== value) {
    if (/^\d{1,9}$/.test(prefixed)) return { productId: prefixed };
    const code = normalizeCode(prefixed);
    if (looksLikeCoatCode(code)) return { code };
    throw new Error(`无效的 COAT 商品引用：${value}`);
  }

  const looksLikeUrl = /^[a-z][a-z0-9+.-]*:/i.test(value) || value.startsWith("/") || value.includes("detail.php") || value.includes("?");
  if (looksLikeUrl) {
    const url = safeUrl(value, baseUrl);
    if (!url) throw new Error(`无效的 COAT 引用：${value}`);
    if (!supportsUrl(url.href)) throw new Error("仅支持 coat.co.jp / www.coat.co.jp 的 COAT 页面");
    if (!/\/products\/detail\.php$/i.test(url.pathname)) throw new Error("仅支持 /products/detail.php 商品详情页 URL");
    const productId = String(url.searchParams.get("product_id") ?? "").trim();
    if (!/^\d{1,9}$/.test(productId)) throw new Error("COAT 详情页 URL 缺少 product_id");
    return { productId };
  }
  if (/^\d{1,9}$/.test(value)) return { productId: value };
  const code = normalizeCode(value.replace(/^coat:/i, ""));
  if (looksLikeCoatCode(code)) return { code };
  throw new Error(`无效的 COAT 商品引用：${value}`);
}

export function createProvider(options = {}) {
  const opts = options && typeof options === "object" ? options : {};
  const baseUrl = normaliseBaseUrl(opts.baseUrl);
  const delayMs = opts.delayMs === undefined ? DEFAULT_DELAY_MS : Number(opts.delayMs);
  if (!Number.isFinite(delayMs) || delayMs < 0) throw new RangeError("COAT 的 delayMs 必须是非负数字");
  const timeoutMs = opts.timeoutMs === undefined ? DEFAULT_TIMEOUT_MS : Number(opts.timeoutMs);
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) throw new RangeError("COAT 的 timeoutMs 必须是正数");
  const fetchImpl = opts.fetchImpl === undefined ? globalThis.fetch : opts.fetchImpl;
  if (typeof fetchImpl !== "function") throw new TypeError("COAT 需要可用的 fetchImpl");
  const userAgent = opts.userAgent === undefined || opts.userAgent === null ? DEFAULT_USER_AGENT : String(opts.userAgent);
  const cache =
    opts.cache && typeof opts.cache.get === "function" && typeof opts.cache.set === "function" ? opts.cache : new Map();

  const cacheKey = (kind, id) => `coat:${baseUrl}:${kind}:${id}`;
  const cookies = new Map([["over18", "Yes"]]);
  const inflight = new Map();
  let queue = Promise.resolve();
  let lastFinishedAt = null;
  let shopIsMemberOnly = false;

  function cookieHeader() {
    return [...cookies.entries()].map(([name, value]) => `${name}=${value}`).join("; ");
  }

  function absorbCookies(response) {
    let values = [];
    try {
      if (response.headers && typeof response.headers.getSetCookie === "function") values = response.headers.getSetCookie();
    } catch {
      values = [];
    }
    if (!values.length && response.headers && typeof response.headers.get === "function") {
      const combined = response.headers.get("set-cookie");
      if (combined) values = combined.split(/,(?=\s*[A-Za-z0-9_\-]+=)/);
    }
    for (const value of values) {
      const match = /^\s*([^=;\s]+)=([^;]*)/.exec(String(value));
      if (match) cookies.set(match[1], match[2]);
    }
  }

  async function scheduled(fn) {
    const run = queue.then(async () => {
      if (lastFinishedAt !== null) {
        const remaining = delayMs - (performance.now() - lastFinishedAt);
        if (remaining > 0) await sleep(remaining);
      }
      try {
        return await fn();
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

  async function request(url) {
    return scheduled(async () => {
      const response = await fetchImpl(url, {
        method: "GET",
        headers: {
          "User-Agent": userAgent,
          Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
          "Accept-Language": "ja,en;q=0.8",
          Cookie: cookieHeader(),
        },
        redirect: "manual",
        signal: AbortSignal.timeout(timeoutMs),
        timeoutSec: Math.max(3, Math.ceil(timeoutMs / 1000)),
      });
      if (!response || typeof response.text !== "function") throw new Error("COAT 请求失败：响应无效");
      absorbCookies(response);
      const status = Number(response.status || 0);
      const location = response.headers && typeof response.headers.get === "function" ? response.headers.get("location") || "" : "";
      const body = status >= 200 && status < 300 ? await response.text() : "";
      return {
        status,
        location,
        body,
        login: status >= 300 && status < 400 && isLoginRedirect(location),
        url: response.url || url,
      };
    });
  }

  function errorForResponse(url, result) {
    if (result.login) {
      const error = new Error(`COAT 页面需要 CLUB CK 会员登录：${url}`);
      error.code = "COAT_LOGIN_REQUIRED";
      error.status = result.status;
      return error;
    }
    const error = new Error(`COAT 请求失败：HTTP ${result.status}${result.location ? ` → ${result.location}` : ""}`);
    error.status = result.status;
    return error;
  }

  async function fetchPublicPage(url, depth = 0) {
    const result = await request(url);
    if (result.login) throw errorForResponse(url, result);
    if (result.status >= 300 && result.status < 400 && result.location && depth < 3) {
      const next = safeUrl(result.location, url);
      if (next && (next.protocol === "http:" || next.protocol === "https:") && ALLOWED_HOSTS.has(next.hostname.toLowerCase())) {
        if (next.protocol === "https:") {
          const error = new Error(`COAT 页面重定向到 HTTPS，但站点证书已过期，不忽略证书校验：${next.href}`);
          error.code = "COAT_HTTPS_CERT";
          throw error;
        }
        return fetchPublicPage(next.href, depth + 1);
      }
    }
    if (result.status !== 200 || !result.body) throw errorForResponse(url, result);
    return result.body;
  }

  function remember(kind, id, loader) {
    const key = cacheKey(kind, id);
    const cached = cache.get(key);
    if (cached !== undefined) return Promise.resolve(cached);
    if (inflight.has(key)) return inflight.get(key);
    const promise = Promise.resolve()
      .then(loader)
      .then((value) => {
        try {
          cache.set(key, value);
        } catch {
          // 只读/受限 cache 注入时忽略写入失败。
        }
        return value;
      })
      .finally(() => inflight.delete(key));
    inflight.set(key, promise);
    return promise;
  }

  function loadHome() {
    return remember("home", "index", async () => {
      const html = await fetchPublicPage(new URL(ROUTE.home, baseUrl).href);
      const tid = /name\s*=\s*["']transactionid["'][^>]*value\s*=\s*["']([^"']+)["']/i.exec(html);
      return { html, transactionId: tid ? tid[1] : "", cards: homeCards(html, baseUrl) };
    });
  }

  function loadNews() {
    return remember("news", "all", async () => {
      const html = await fetchPublicPage(newsUrlFor(baseUrl));
      return newsWorks(html, baseUrl);
    });
  }

  function loadCatalog() {
    return remember("catalog", "all", async () => {
      const home = await loadHome();
      let news = [];
      let newsError = "";
      try {
        news = await loadNews();
      } catch (error) {
        // 公告页不可用时仍保留首页可确认的近期作品。
        newsError = String(error && error.message ? error.message : error);
      }
      const byId = new Map();
      const works = [];
      for (const work of [...home.cards, ...news]) {
        const existing = byId.get(work.externalId);
        if (existing) mergeInto(existing, work);
        else {
          byId.set(work.externalId, work);
          works.push(work);
        }
      }
      if (newsError) for (const work of works) work.raw.newsError = newsError;
      return works;
    });
  }

  async function tryShopSearch(keyword, transactionId) {
    if (shopIsMemberOnly) return null;
    const url = searchUrlFor(keyword, transactionId, baseUrl);
    let result;
    try {
      result = await request(url);
    } catch {
      return null;
    }
    if (result.login) {
      shopIsMemberOnly = true;
      return null;
    }
    if (result.status !== 200 || !result.body || looksLikeLoginPage(result.body)) {
      if (looksLikeLoginPage(result.body)) shopIsMemberOnly = true;
      return null;
    }
    return listItems(result.body, baseUrl);
  }

  async function fetchDetail(ref) {
    const parsed = parseRef(ref, baseUrl);
    let productId = parsed.productId || "";
    let code = parsed.code || "";
    if (!productId && code) {
      const catalog = await loadCatalog();
      const match = catalog.find((work) => codeKey(work.code) === codeKey(code));
      if (!match) throw new Error(`COAT 公开页面未找到番号：${code}`);
      productId = match.externalId;
    }

    const key = cacheKey("detail", productId);
    const cached = cache.get(key);
    if (cached) return cloneWork(cached);

    if (!shopIsMemberOnly) {
      const url = detailUrlFor(productId, baseUrl);
      let result;
      try {
        result = await request(url);
      } catch (error) {
        result = null;
        if (error && (error.name === "TimeoutError" || error.name === "AbortError")) throw error;
      }
      if (result && result.login) shopIsMemberOnly = true;
      if (result && result.status === 200 && result.body && looksLikeLoginPage(result.body)) shopIsMemberOnly = true;
      if (result && result.status === 200 && result.body && !looksLikeLoginPage(result.body)) {
        const detail = parseDetailHtml(result.body, productId, baseUrl);
        if (detail) {
          cache.set(key, detail);
          return cloneWork(detail);
        }
      }
      if (result && result.status === 404) {
        // 会员墙之外的 404：继续尝试公开目录，找不到时给出 404。
        const missingStatus = 404;
        const catalog = await loadCatalog();
        const fallback = catalog.find((work) => work.externalId === productId);
        if (fallback) return publicFallback(fallback, key);
        const error = new Error(`COAT 未找到商品：product_id=${productId}`);
        error.status = missingStatus;
        throw error;
      }
    }

    const catalog = await loadCatalog();
    const found = catalog.find((work) => work.externalId === productId);
    if (found) return publicFallback(found, key);
    throw new Error(
      `COAT 商品详情（product_id=${productId}）当前需 CLUB CK 会员登录，公开首页与公告页未找到该作品；匿名只能读取公开可见线索`,
    );
  }

  function publicFallback(work, key) {
    const result = cloneWork(work);
    result.raw = { ...result.raw, shopAccess: "member_only" };
    try {
      cache.set(key, result);
    } catch {
      // ignore cache write failure
    }
    return cloneWork(result);
  }

  async function search(query, searchOptions = {}) {
    const keyword = query === undefined || query === null ? "" : String(query).trim();
    const max = normalizeLimit(searchOptions && searchOptions.limit !== undefined ? searchOptions.limit : 8);
    if (!keyword || max === 0) return [];

    const home = await loadHome();
    const shopItems = await tryShopSearch(keyword, home.transactionId);
    if (shopItems && shopItems.length) {
      const top = rankWorks(shopItems, keyword, max);
      if (top.length) {
        const works = [];
        for (const summary of top) {
          try {
            works.push(await fetchDetail(summary.externalId));
          } catch (error) {
            const fallback = cloneWork(summary);
            fallback.raw.detailError = String(error && error.message ? error.message : error);
            works.push(fallback);
          }
        }
        return works;
      }
    }

    const catalog = await loadCatalog();
    return rankWorks(catalog, keyword, max).map(cloneWork);
  }

  return { info, supportsUrl, search, fetchDetail };
}
