// KO VIDEO（ko-video.com）公开商品页适配器。仅使用 Node 内置能力。

export const info = Object.freeze({
  id: "kocompany",
  name: "KO VIDEO",
  homepage: "https://ko-video.com/",
  description: "KO VIDEO（KOカンパニー）官方商品目录：按关键词查询，解析作品编号、标题、剧情、厂牌、演员与剧照。",
  mode: "按需查询",
  kind: "official",
  hosts: Object.freeze(["ko-video.com", "www.ko-video.com"]),
});

const DEFAULT_BASE_URL = "https://ko-video.com";
const DEFAULT_DELAY_MS = 900;
const DEFAULT_TIMEOUT_MS = 30000;
const DEFAULT_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const ALLOWED_HOSTS = new Set(info.hosts);
const PRODUCT_CODE_RE = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;
const SALES_SUFFIX_RE = /_(?:DVD|BLU-?RAY|BD|DL|DOWNLOAD)$/i;
// 站点“モデル”栏偶尔直接给类型名而没有 mgenre 链接。
const MODEL_TYPE_NAMES = new Set([
  "普通・スジ筋",
  "筋肉・ガチムチ",
  "アスリート・体育会系",
  "スリム・細め",
  "GMPD",
  "イケメン・アイドル",
  "オトコノ娘",
]);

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
  return String(value ?? "").replace(/\s+/g, " ").trim();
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

function resolveHttpUrl(value, baseUrl) {
  const raw = String(value ?? "").trim();
  if (!raw) return "";
  try {
    const url = new URL(raw, baseUrl);
    return url.protocol === "http:" || url.protocol === "https:" ? url.href : "";
  } catch {
    return "";
  }
}

function safeUrl(value, baseUrl) {
  try {
    return new URL(String(value ?? "").trim(), baseUrl);
  } catch {
    return null;
  }
}

function pushUnique(list, value) {
  const text = collapseWhitespace(value);
  if (text && !list.includes(text)) list.push(text);
  return list;
}

export function normalizeCode(productCode) {
  let code = String(productCode ?? "").trim();
  while (SALES_SUFFIX_RE.test(code)) code = code.replace(SALES_SUFFIX_RE, "");
  return code.toUpperCase();
}

function cleanTitle(rawTitle) {
  let title = collapseWhitespace(rawTitle);
  for (let round = 0; round < 4; round += 1) {
    const next = title
      .replace(/^【\s*[^】]*?\d+(?:\.\d+)?\s*[%％]\s*OFF[^】]*?\s*】\s*/iu, "")
      .replace(/^【\s*(?:早割|早期|予約|期間限定|SALE|セール|クーポン|OFF)[^】]*(?:OFF|オフ|割引|値引|\d+\s*円)[^】]*】\s*/iu, "")
      .trim();
    if (next === title) break;
    title = next;
  }
  return title;
}

function normalizeBaseUrl(value) {
  const raw = value === undefined || value === null || String(value).trim() === "" ? DEFAULT_BASE_URL : String(value).trim();
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("KO VIDEO 的 baseUrl 不是有效 URL");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("KO VIDEO 的 baseUrl 仅支持 http/https");
  }
  url.hash = "";
  url.search = "";
  return url.href.replace(/\/+$/, "");
}

function detailUrlFor(productCode, baseUrl) {
  const url = new URL("/products/detail.php", baseUrl);
  url.searchParams.set("product_code", productCode);
  return url.href;
}

function listUrlFor(keyword, baseUrl) {
  const url = new URL("/products/list.php", baseUrl);
  url.searchParams.set("name", keyword);
  return url.href;
}

function isValidProductCode(value) {
  return typeof value === "string" && value.length <= 128 && PRODUCT_CODE_RE.test(value);
}

function parseProductRef(ref, baseUrl) {
  if (typeof ref !== "string") throw new TypeError("KO VIDEO 需要商品编号或详情页 URL 字符串");
  const value = ref.trim();
  if (!value) throw new Error("KO VIDEO 需要商品编号或详情页 URL");

  const looksLikeUrl =
    /^[a-z][a-z0-9+.-]*:/i.test(value) ||
    value.startsWith("/") ||
    value.includes("detail.php") ||
    value.includes("?");
  let productCode = value;
  if (looksLikeUrl) {
    const url = safeUrl(value, baseUrl);
    if (!url) throw new Error(`无效的 KO VIDEO 商品引用：${value}`);
    if (!supportsUrl(url.href)) throw new Error("仅支持 ko-video.com / www.ko-video.com 域名的 KO VIDEO 详情页");
    if (url.pathname !== "/products/detail.php") throw new Error("仅支持 /products/detail.php 商品详情页 URL");
    productCode = String(url.searchParams.get("product_code") ?? "").trim();
    if (!productCode) throw new Error("KO VIDEO 详情页 URL 缺少 product_code");
  }
  if (!isValidProductCode(productCode)) throw new Error(`无效的 KO VIDEO 商品编号：${productCode}`);
  return productCode;
}

function extractListItems(html, baseUrl) {
  const works = [];
  const seen = new Set();
  const listPattern = /<ul\b[^>]*class\s*=\s*["'][^"']*\bitem_list\b[^"']*["'][^>]*>([\s\S]*?)<\/ul>/gi;
  let listMatch;
  while ((listMatch = listPattern.exec(html)) !== null) {
    const itemPattern = /<li\b[^>]*>([\s\S]*?)<\/li>/gi;
    let itemMatch;
    while ((itemMatch = itemPattern.exec(listMatch[1])) !== null) {
      const itemHtml = itemMatch[1];
      const anchor = /<a\b([^>]*)>([\s\S]*?)<\/a>/i.exec(itemHtml);
      if (!anchor) continue;
      const href = getAttribute(anchor[1], "href");
      const link = safeUrl(href, baseUrl);
      if (!link || link.pathname !== "/products/detail.php") continue;
      const productCode = String(link.searchParams.get("product_code") ?? "").trim();
      if (!isValidProductCode(productCode) || seen.has(productCode)) continue;

      const inner = anchor[2];
      const imgMatch = /<img\b([^>]*)>/i.exec(inner);
      const imgAttrs = imgMatch ? imgMatch[1] : "";
      let rawTitle = "";
      const titleHtml = inner.replace(
        /<div\b[^>]*class\s*=\s*["'][^"']*\blist_tag\b[^"']*["'][^>]*>[\s\S]*?<\/div>/i,
        " ",
      );
      const spanMatch = /<span\b[^>]*>([\s\S]*?)<\/span>/i.exec(titleHtml);
      if (spanMatch) rawTitle = htmlToText(spanMatch[1]);
      if (!rawTitle) rawTitle = collapseWhitespace(getAttribute(imgAttrs, "alt"));
      const title = cleanTitle(rawTitle);
      if (!title) continue;

      let imageSrc = getAttribute(imgAttrs, "src");
      if (!imageSrc || /^data:/i.test(imageSrc)) {
        imageSrc = getAttribute(imgAttrs, "data-src") || getAttribute(imgAttrs, "data-original");
      }
      const coverUrl = resolveHttpUrl(imageSrc, baseUrl);
      const sourceUrl = detailUrlFor(productCode, baseUrl);
      seen.add(productCode);
      works.push({
        source: info.id,
        externalId: productCode,
        sourceUrl,
        code: normalizeCode(productCode),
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
        raw: { productCode, rawTitle },
      });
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

// 只用于排序：编号精确 > 编号前缀 > 标题精确/前缀/包含 > 常见多词命中。
function relevanceScore(work, query) {
  const q = fold(query);
  const qCompact = compact(query);
  if (!qCompact) return 0;

  const rawCode = fold(work.externalId);
  const code = fold(work.code);
  const rawCompact = compact(work.externalId);
  const codeCompact = compact(work.code);
  const qBaseCompact = compact(normalizeCode(query));
  const title = fold(work.title);
  const titleCompact = compact(work.title);
  let score = 0;

  if (rawCode === q || (rawCompact === qCompact && qCompact.length >= 3)) score += 1200;
  else if ((code && code === q) || (codeCompact && codeCompact === qCompact)) score += 1100;
  else if (qBaseCompact && codeCompact && codeCompact === qBaseCompact) score += 900;
  else {
    const codeQuery = q.includes("_") && qCompact.length > qBaseCompact.length ? qBaseCompact : qCompact;
    const targetCode = codeCompact || rawCompact;
    if (
      codeQuery.length >= 3 &&
      /^[a-z0-9-]+$/.test(codeQuery) &&
      targetCode.startsWith(codeQuery)
    ) {
      score += 600 + Math.max(0, 80 - 10 * (targetCode.length - codeQuery.length));
    } else if (codeQuery.length >= 4 && targetCode.includes(codeQuery)) {
      score += 180;
    }
  }

  if (title) {
    if (title === q || titleCompact === qCompact) score += 1000;
    else if (title.startsWith(q) || (qCompact && titleCompact.startsWith(qCompact))) score += 750;
    else if (title.includes(q) || (qCompact && titleCompact.includes(qCompact))) score += 550;
  }

  const tokens = q.split(/\s+/).filter((token) => compact(token));
  if (tokens.length > 1) {
    const targetCode = codeCompact || rawCompact;
    for (const token of tokens) {
      const tokenCompact = compact(token);
      if (!tokenCompact || tokenCompact === qCompact) continue;
      if (rawCompact === tokenCompact || codeCompact === tokenCompact) score += 160;
      else if (title.includes(token) || titleCompact.includes(tokenCompact)) score += 120;
      else if (tokenCompact.length >= 3 && targetCode.includes(tokenCompact)) score += 60;
    }
  }
  return score;
}

function rankWorks(works, query) {
  return works
    .map((work, index) => ({ work, index, score: relevanceScore(work, query) }))
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map((entry) => entry.work);
}

function cloneWork(work) {
  return {
    ...work,
    sampleImages: [...work.sampleImages],
    actors: work.actors.map((actor) => ({ ...actor })),
    tags: [...work.tags],
    raw: work.raw && typeof work.raw === "object" ? { ...work.raw } : work.raw,
  };
}

function extractDetailTitle(html) {
  const titleBar = /<div\b[^>]*class\s*=\s*["'][^"']*\btitle_bar\b[^"']*["'][^>]*>[\s\S]*?<h2\b[^>]*>([\s\S]*?)<\/h2>/i.exec(html);
  if (titleBar) return htmlToText(titleBar[1]);
  const anyH2 = /<h2\b[^>]*>([\s\S]*?)<\/h2>/i.exec(html);
  return anyH2 ? htmlToText(anyH2[1]) : "";
}

function extractFields(html) {
  const block = /<div\b[^>]*class\s*=\s*["'][^"']*\bdetail_product\b[^"']*["'][^>]*>([\s\S]*?)<\/div>/i.exec(html);
  const fields = [];
  if (!block) return fields;
  const pattern = /<dt\b[^>]*>([\s\S]*?)<\/dt>\s*<dd\b[^>]*>([\s\S]*?)<\/dd>/gi;
  let match;
  while ((match = pattern.exec(block[1])) !== null) {
    fields.push({ name: htmlToText(match[1]).replace(/\s+/g, ""), html: match[2] });
  }
  return fields;
}

function findField(fields, key) {
  const field = fields.find((item) => item.name.includes(key));
  return field ? field.html : "";
}

function stripLeadingColon(text) {
  return String(text ?? "").replace(/^[\s:：]+/, "").trim();
}

function parseMakerLabel(html, baseUrl) {
  let studio = "";
  let label = "";
  for (const anchor of extractAnchors(html)) {
    const url = safeUrl(anchor.href, baseUrl);
    if (!url) continue;
    if (url.searchParams.has("maker") && !studio) studio = anchor.text;
    if (url.searchParams.has("label") && !label) label = anchor.text;
  }
  if (!studio || !label) {
    const parts = stripLeadingColon(htmlToText(html))
      .split(/\s*[\/／]\s*/)
      .map((part) => part.trim())
      .filter(Boolean);
    if (parts.length) {
      if (!studio) studio = parts[0] || "";
      if (!label) label = parts[1] || "";
    }
  }
  return { studio, label };
}

function parseSeriesAndGenres(html, baseUrl) {
  let series = "";
  const genres = [];
  for (const anchor of extractAnchors(html)) {
    const url = safeUrl(anchor.href, baseUrl);
    if (!url || !anchor.text) continue;
    if (url.searchParams.has("series") && !series) series = anchor.text;
    else if (url.searchParams.has("genre")) pushUnique(genres, anchor.text);
  }
  return { series, genres };
}

function classifyModels(html, baseUrl) {
  const actorNames = [];
  const typeTags = [];
  const anchors = extractAnchors(html);
  if (anchors.length) {
    for (const anchor of anchors) {
      const name = anchor.text;
      if (!name) continue;
      const url = safeUrl(anchor.href, baseUrl);
      const isType = Boolean(url && url.searchParams.has("mgenre")) || MODEL_TYPE_NAMES.has(name);
      if (isType) pushUnique(typeTags, name);
      else pushUnique(actorNames, name);
    }
    return { actorNames, typeTags };
  }

  const plain = stripLeadingColon(htmlToText(html));
  if (!plain) return { actorNames, typeTags };
  const spaced = plain.split(/\s+/).filter(Boolean);
  const separated = plain.split(/[、,，\/／]+/).map((part) => part.trim()).filter(Boolean);
  if (MODEL_TYPE_NAMES.has(plain)) {
    typeTags.push(plain);
  } else if (spaced.length > 1 && spaced.every((part) => MODEL_TYPE_NAMES.has(part))) {
    for (const part of spaced) pushUnique(typeTags, part);
  } else if (separated.length > 1 && separated.every((part) => MODEL_TYPE_NAMES.has(part))) {
    for (const part of separated) pushUnique(typeTags, part);
  } else {
    pushUnique(actorNames, plain);
  }
  return { actorNames, typeTags };
}

function extractActorBlockNames(html, baseUrl) {
  const blocks = [];
  const regionPattern = /<!--\s*▼\s*商品詳細\/出演モデル\s*-->([\s\S]*?)<!--\s*▲\s*商品詳細\/出演モデル\s*-->/g;
  let regionMatch;
  let hasRegion = false;
  while ((regionMatch = regionPattern.exec(html)) !== null) {
    hasRegion = true;
    blocks.push(regionMatch[1]);
  }
  if (!hasRegion) {
    const perfPattern = /<div\b[^>]*class\s*=\s*["'][^"']*\bmodel_performance\b[^"']*["'][^>]*>([\s\S]*?)<!--\s*\/model_performance\s*-->/gi;
    let perfMatch;
    while ((perfMatch = perfPattern.exec(html)) !== null) {
      if (/<h3\b[^>]*>\s*出演モデル\s*<\/h3>/i.test(perfMatch[1])) blocks.push(perfMatch[1]);
    }
  }

  const names = [];
  for (const block of blocks) {
    for (const anchor of extractAnchors(block)) {
      const url = safeUrl(anchor.href, baseUrl);
      if (!url || !/\/products\/model\.php$/i.test(url.pathname) || !url.searchParams.has("model_id")) continue;
      let name = anchor.text;
      if (!name) {
        const image = /<img\b([^>]*)>/i.exec(anchor.html);
        if (image) name = collapseWhitespace(getAttribute(image[1], "alt"));
      }
      pushUnique(names, name);
    }
  }
  return names;
}

function galleryUrls(containerHtml, baseUrl) {
  const urls = [];
  for (const anchor of extractAnchors(containerHtml)) {
    const resolved = resolveHttpUrl(anchor.href, baseUrl);
    if (resolved && !urls.includes(resolved)) urls.push(resolved);
  }
  return urls;
}

function extractGallery(html, baseUrl) {
  let hrefs = [];
  const mainItem = /<ul\b[^>]*\bid\s*=\s*["']main_item["'][^>]*>([\s\S]*?)<\/ul>/i.exec(html);
  if (mainItem) hrefs = galleryUrls(mainItem[1], baseUrl);
  if (!hrefs.length) {
    const grouped = extractAnchors(html).filter(
      (anchor) => getAttribute(anchor.attrs, "data-fancybox-group").toLowerCase() === "gallery",
    );
    for (const anchor of grouped) {
      const resolved = resolveHttpUrl(anchor.href, baseUrl);
      if (resolved && !hrefs.includes(resolved)) hrefs.push(resolved);
    }
  }

  let coverUrl = hrefs[0] || "";
  const sampleImages = hrefs.slice(1);
  if (!coverUrl) {
    // 物贩页（PPG*）没有 main_item，主图在 tokuten_img 中。
    const goods = /<div\b[^>]*class\s*=\s*["'][^"']*\btokuten_img\b[^"']*["'][^>]*>([\s\S]*?)<\/div>/i.exec(html);
    if (goods) {
      for (const anchor of extractAnchors(goods[1])) {
        coverUrl = resolveHttpUrl(anchor.href, baseUrl);
        if (coverUrl) break;
      }
      if (!coverUrl) {
        const image = /<img\b([^>]*)>/i.exec(goods[1]);
        if (image) {
          coverUrl = resolveHttpUrl(getAttribute(image[1], "src") || getAttribute(image[1], "data-src"), baseUrl);
        }
      }
    }
  }
  return { coverUrl, sampleImages };
}

function extractPlot(html) {
  const match = /<p\b[^>]*class\s*=\s*["'][^"']*\bdeitail_txt\b[^"']*["'][^>]*>([\s\S]*?)<\/p>/i.exec(html);
  if (!match) return "";
  let fragment = match[1].replace(/\r\n?/g, "\n");
  // 原始换行只是 HTML 排版空白；语义换行只来自 <br>。
  fragment = fragment.replace(/\n/g, " ").replace(/<br\b[^>]*>/gi, "\n");
  fragment = fragment.replace(/<!--[\s\S]*?-->/g, "").replace(/<[^>]*>/g, "");
  fragment = decodeEntities(fragment).replace(/\u00a0/g, " ");
  const lines = fragment.split("\n").map((line) => line.replace(/[ \t\f\v]+/g, " ").trim());
  while (lines.length && !lines[0]) lines.shift();
  while (lines.length && !lines[lines.length - 1]) lines.pop();
  return lines.join("\n").replace(/\n{3,}/g, "\n\n");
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

function parseReleaseDate(fields, html) {
  const field = findField(fields, "発売日");
  if (field) return parseDateText(field);
  const goods = /<span\b[^>]*>\s*商品発売日\s*[:：]?\s*([^<]+)<\/span>/i.exec(html);
  return goods ? parseDateText(goods[1]) : null;
}

function parseRuntime(fragment) {
  if (!fragment) return null;
  const text = htmlToText(fragment).normalize("NFKC");
  const minutes = /(\d+)\s*分/.exec(text);
  if (minutes) {
    const value = Number(minutes[1]);
    return value > 0 ? value : null;
  }
  const hours = /(\d+(?:\.\d+)?)\s*時間/.exec(text);
  if (hours) {
    const value = Math.round(Number(hours[1]) * 60);
    return value > 0 ? value : null;
  }
  return null;
}

function parseDetailHtml(html, productCode, baseUrl) {
  const rawTitle = extractDetailTitle(html);
  if (!rawTitle) throw new Error(`KO VIDEO 详情页无法识别标题：${productCode}`);
  if (rawTitle === "エラー") throw new Error(`KO VIDEO 未找到商品：${productCode}`);
  const title = cleanTitle(rawTitle);
  if (!title) throw new Error(`KO VIDEO 商品标题为空：${productCode}`);

  const fields = extractFields(html);
  const { studio, label } = parseMakerLabel(findField(fields, "メーカー"), baseUrl);
  const { series, genres } = parseSeriesAndGenres(findField(fields, "シリーズ"), baseUrl);
  const models = classifyModels(findField(fields, "モデル"), baseUrl);
  const actorNames = [...models.actorNames];
  for (const name of extractActorBlockNames(html, baseUrl)) pushUnique(actorNames, name);
  const tags = [...genres];
  for (const tag of models.typeTags) pushUnique(tags, tag);

  const gallery = extractGallery(html, baseUrl);
  return {
    source: info.id,
    externalId: productCode,
    sourceUrl: detailUrlFor(productCode, baseUrl),
    code: normalizeCode(productCode),
    title,
    originalTitle: title,
    plot: extractPlot(html),
    releaseDate: parseReleaseDate(fields, html),
    runtime: parseRuntime(findField(fields, "収録時間")),
    studio,
    label,
    series,
    director: "",
    rating: null,
    coverUrl: gallery.coverUrl,
    fanartUrl: gallery.sampleImages[0] || "",
    sampleImages: gallery.sampleImages,
    actors: actorNames.map((name) => ({ name })),
    tags,
    raw: { productCode, rawTitle },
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
  if (!Number.isFinite(delayMs) || delayMs < 0) throw new RangeError("KO VIDEO 的 delayMs 必须是非负数字");
  const timeoutMs = opts.timeoutMs === undefined ? DEFAULT_TIMEOUT_MS : Number(opts.timeoutMs);
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) throw new RangeError("KO VIDEO 的 timeoutMs 必须是正数");
  const fetchImpl = opts.fetchImpl === undefined ? globalThis.fetch : opts.fetchImpl;
  if (typeof fetchImpl !== "function") throw new TypeError("KO VIDEO 需要可用的 fetchImpl");
  const userAgent = opts.userAgent === undefined || opts.userAgent === null ? DEFAULT_USER_AGENT : String(opts.userAgent);
  const cache =
    opts.cache && typeof opts.cache.get === "function" && typeof opts.cache.set === "function" ? opts.cache : new Map();

  let queue = Promise.resolve();
  let lastFinishedAt = null;
  const cacheKey = (kind, id) => `kocompany:${baseUrl}:${kind}:${id}`;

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
        if (!response || typeof response.text !== "function") {
          throw new Error("KO VIDEO 请求失败：响应无效");
        }
        if (
          response.ok === false ||
          (typeof response.status === "number" && (response.status < 200 || response.status >= 300))
        ) {
          const detail = response.statusText ? ` ${response.statusText}` : "";
          const error = new Error(`KO VIDEO 请求失败：HTTP ${response.status}${detail}`);
          error.status = response.status;
          throw error;
        }
        return await response.text();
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

  async function fetchDetail(ref) {
    const productCode = parseProductRef(ref, baseUrl);
    const key = cacheKey("detail", productCode);
    const cached = cache.get(key);
    if (cached) return cloneWork(cached);
    const html = await request(detailUrlFor(productCode, baseUrl));
    const work = parseDetailHtml(html, productCode, baseUrl);
    cache.set(key, work);
    return cloneWork(work);
  }

  async function search(query, searchOptions = {}) {
    const keyword = query === undefined || query === null ? "" : String(query).trim();
    const max = normalizeLimit(searchOptions && searchOptions.limit !== undefined ? searchOptions.limit : 8);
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
        // 补全剧情、演员、厂牌与剧照；详情失败时仍保留列表页可用线索。
        works.push(await fetchDetail(summary.externalId));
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
