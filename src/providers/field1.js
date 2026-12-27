// FIELD EXPRESS / ACTIVE 官方商店（field1.co.jp）公开页面适配器。仅使用 Node 内置能力。
//
// 站点实况（2026-12 探测）：
// - https://field1.co.jp/ 是 WordPress + Welcart 商店；裸首页是年龄确认页，
//   带 ?entered=true 进入。站内搜索（/?s=）与作品详情页无需该参数也能直接打开。
// - 搜索：GET /?s=<关键词>，结果在 <div class="search-li type-grid"> 内的 <article> 卡片。
// - 详情：GET /item/itemgenre/sell-dvd/dvd-<ath|ssr|deb|npg>/<slug>/
//         或 /item/itemgenre/sell-movie/mv-<ath|ssr|deb|npg|stj|spk>/<slug>/
// - 站内搜索不索引 slug（ath08d 搜不到），所以纯番号查询先按 slug 模式直连详情。
// - 详情页公开：标题、简介、收录时长、封面、样例图；VOD 另有规格表（発売日多为「2005年」）。
// - 出演者、标签、系列、导演在公开详情页没有对应字段，保持空值，不伪造。
// - 当前页面为 UTF-8；仍按响应头/meta 的 charset 解码，兼容 Shift_JIS/EUC-JP。

export const info = Object.freeze({
  id: "field1",
  name: "FIELD EXPRESS",
  homepage: "https://field1.co.jp/",
  description:
    "FIELD EXPRESS / ACTIVE 官方商店（WordPress + Welcart）：按番号或关键词查询公开作品页，解析标题、简介、收录时长、封面与样例图；VOD 可解析规格表与发行年份。公开页没有演员、标签、系列与导演字段。",
  mode: "按需查询",
  kind: "official",
  hosts: Object.freeze(["field1.co.jp", "www.field1.co.jp"]),
  // 从公开分类页/详情 slug 实测归并的前缀（ATH/SSR/DEB/NPG 为现役系列，其余见 sell-dvd/other 与动画面）。
  codePrefixes: Object.freeze(["ATH", "SSR", "DEB", "NPG", "STJ", "SPK", "NSS", "EXPD", "V6", "SS", "HM"]),
  titleKeywords: Object.freeze([
    "FIELD EXPRESS",
    "FIELD OFFICIAL STORE",
    "ACTIVE｜FIELD",
    "アスリート",
    "Athlete",
    "Surf Surf Revolution",
    "DEBUT",
    "ナンパでGO",
    "ストリートジュニア",
    "SPIKE",
  ]),
});

const DEFAULT_BASE_URL = "https://field1.co.jp";
const DEFAULT_DELAY_MS = 900;
const DEFAULT_TIMEOUT_MS = 30000;
const DEFAULT_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const ALLOWED_HOSTS = new Set(info.hosts);
const SLUG_RE = /^[a-z0-9][a-z0-9_]{1,63}$/;
const SALES_SUFFIX_RE = /[_-](?:DVD|BLU-?RAY|BD|DL|DOWNLOAD|WEB|RENTAL)$/i;
const ITEM_PATH_RE = /^\/item\/itemgenre\/([^/]+)\/([^/]+)\/([^/]+)\/?$/i;
const MAX_RESULTS = 100;

const DVD_CATS = Object.freeze({
  ath: "dvd-ath",
  ssr: "dvd-ssr",
  deb: "dvd-deb",
  npg: "dvd-npg",
});
const VOD_CATS = Object.freeze({
  ath: "mv-ath",
  ssr: "mv-ssr",
  deb: "mv-deb",
  npg: "mv-npg",
  stj: "mv-stj",
  spk: "mv-spk",
});
// 公开分类名（来自导航与分类页），作为系列名；other 不是系列，留空。
const SERIES_BY_CATEGORY = Object.freeze({
  "dvd-ath": "Athlete-アスリート",
  "mv-ath": "Athlete-アスリート",
  "dvd-ssr": "Surf Surf Revolution",
  "mv-ssr": "Surf Surf Revolution",
  "dvd-deb": "DEBUT-デビュー",
  "mv-deb": "DEBUT-デビュー",
  "dvd-npg": "ナンパでGO！",
  "mv-npg": "ナンパでGO！",
  "mv-stj": "ストリートジュニア",
  "mv-spk": "SPIKE-スパイク",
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
  return String(value ?? "").replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();
}

function htmlToText(fragment) {
  const withoutComments = String(fragment ?? "").replace(/<!--[\s\S]*?-->/g, " ");
  return collapseWhitespace(decodeEntities(withoutComments.replace(/<[^>]*>/g, " ")));
}

function htmlToParagraphs(fragment) {
  let text = String(fragment ?? "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<br\b[^>]*>/gi, "\n")
    .replace(/<\/(?:p|div|li)\s*>/gi, "\n")
    .replace(/<[^>]*>/g, "");
  text = decodeEntities(text).replace(/\u00a0/g, " ");
  const lines = text.split(/\r?\n/).map((line) => line.replace(/[ \t\f\v\u3000]+/g, " ").trim());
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

function safeUrl(value, baseUrl) {
  try {
    return new URL(String(value ?? "").trim(), baseUrl);
  } catch {
    return null;
  }
}

function resolveHttpUrl(value, baseUrl) {
  const raw = String(value ?? "").trim();
  if (!raw || /^data:/i.test(raw) || /^javascript:/i.test(raw)) return "";
  const url = safeUrl(raw, baseUrl);
  return url && (url.protocol === "http:" || url.protocol === "https:") ? url.href : "";
}

function isImageUrl(value) {
  return /\.(?:jpe?g|png|webp|gif)(?:$|[?#])/i.test(String(value ?? ""));
}

function pushUnique(list, value) {
  const text = collapseWhitespace(value);
  if (text && !list.includes(text)) list.push(text);
  return list;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function normalizeCharset(name) {
  const value = String(name ?? "").toLowerCase().replace(/["'\s]/g, "");
  if (["shift_jis", "shift-jis", "sjis", "x-sjis", "ms_kanji", "windows-31j", "cp932", "csWindows31J".toLowerCase()].includes(value)) {
    return "shift_jis";
  }
  if (["euc-jp", "eucjp", "x-euc-jp", "cseucpkdfmtjapanese"].includes(value)) return "euc-jp";
  if (["utf8", "utf-8", "unicode-1-1-utf-8"].includes(value)) return "utf-8";
  if (["iso-2022-jp", "csiso2022jp"].includes(value)) return "iso-2022-jp";
  return value || "utf-8";
}

/** 按 BOM、响应头 charset、HTML meta charset 的顺序解码页面。 */
function decodeHtmlBytes(bytes, contentType) {
  const buffer = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let charset = "";
  if (buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf) charset = "utf-8";
  else if (buffer[0] === 0xfe && buffer[1] === 0xff) charset = "utf-16be";
  else if (buffer[0] === 0xff && buffer[1] === 0xfe) charset = "utf-16le";
  if (!charset) {
    const headerMatch = /charset\s*=\s*["']?([^;"'\s]+)/i.exec(String(contentType ?? ""));
    charset = headerMatch ? headerMatch[1] : "";
  }
  if (!charset) {
    const head = Buffer.from(buffer.subarray(0, 4096)).toString("latin1");
    const meta =
      /<meta\b[^>]*charset\s*=\s*["']?\s*([a-z0-9._-]+)/i.exec(head) ||
      /<meta\b[^>]*content\s*=\s*["'][^"']*charset\s*=\s*([a-z0-9._-]+)/i.exec(head);
    charset = meta ? meta[1] : "utf-8";
  }
  const label = normalizeCharset(charset);
  try {
    return new TextDecoder(label).decode(buffer);
  } catch {
    return new TextDecoder("utf-8").decode(buffer);
  }
}

export function normalizeCode(value) {
  let code = String(value ?? "").normalize("NFKC").trim();
  code = code.replace(/^[\[【「『(（]+|[\]】」』)）]+$/g, "");
  code = code.replace(/[\s\u3000]+/g, "");
  while (SALES_SUFFIX_RE.test(code)) code = code.replace(SALES_SUFFIX_RE, "");
  return code.toUpperCase();
}

// 站内 URL slug：小写、不含连字符（ath08d / ath08mv_07）。
function slugFromCode(value) {
  // VOD 章节 slug 是 ath08mv_07；兼容 ATH08MV-07 / ATH08MV07 两种输入。
  const normalized = normalizeCode(value).replace(/(MV)[-_]?(\d+)$/i, "$1_$2");
  return normalized
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, "");
}

function looksLikeSiteCode(value) {
  const slug = slugFromCode(value);
  if (slug.length < 2) return false;
  // 纯前缀（NSS / EXPD / V6 等旧作）与旧作动画面全量 slug（nssmv_all）。
  if (info.codePrefixes.some((prefix) => prefix.toLowerCase() === slug)) return true;
  if (/^[a-z]{2,8}mv_(?:all|\d+)$/.test(slug)) return true;
  return /^[a-z]{1,6}\d{1,4}[a-z]?(?:mv)?(?:_[a-z0-9]+)?$/.test(slug);
}

function normalizeLimit(value) {
  if (value === undefined) return 8;
  const number = Number(value);
  if (Number.isNaN(number) || number <= 0) return 0;
  if (!Number.isFinite(number)) return MAX_RESULTS;
  return Math.min(MAX_RESULTS, Math.floor(number));
}

function normalizeBaseUrl(value) {
  const raw = value === undefined || value === null || String(value).trim() === "" ? DEFAULT_BASE_URL : String(value).trim();
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("FIELD EXPRESS 的 baseUrl 不是有效 URL");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("FIELD EXPRESS 的 baseUrl 仅支持 http/https");
  }
  url.hash = "";
  url.search = "";
  return url.href.replace(/\/+$/, "");
}

function searchUrlFor(keyword, baseUrl) {
  const url = new URL("/", baseUrl);
  url.searchParams.set("s", keyword);
  return url.href;
}

function detailUrlFor(pathname, baseUrl) {
  return new URL(pathname, baseUrl).href;
}

function parseItemPath(pathname) {
  const match = ITEM_PATH_RE.exec(String(pathname ?? ""));
  if (!match) return null;
  try {
    return {
      genre: decodeURIComponent(match[1]),
      cat: decodeURIComponent(match[2]).toLowerCase(),
      slug: decodeURIComponent(match[3]).toLowerCase(),
    };
  } catch {
    return null;
  }
}

function candidatePathsForSlug(slug) {
  const value = String(slug ?? "").toLowerCase();
  const paths = [];
  const add = (pathname) => {
    if (pathname && !paths.includes(pathname)) paths.push(pathname);
  };
  const match = /^([a-z]{1,6})(\d{1,4})([a-z0-9_]*)$/.exec(value);
  const looksLikeVodSlug = /mv(?:_[a-z0-9]+)?$/.test(value);
  if (match) {
    const prefix = match[1];
    const rest = match[3];
    if (VOD_CATS[prefix] && /^mv(?:_[a-z0-9]+)?$/.test(rest)) {
      add(`/item/itemgenre/sell-movie/${VOD_CATS[prefix]}/${value}/`);
    } else if (looksLikeVodSlug) {
      // nss / v6 / expd / ss / hm 等旧作动画面统一在 mv-other。
      add(`/item/itemgenre/sell-movie/mv-other/${value}/`);
    } else if (DVD_CATS[prefix] && rest === "d") {
      add(`/item/itemgenre/sell-dvd/${DVD_CATS[prefix]}/${value}/`);
    } else if ((prefix === "stj" || prefix === "spk") && rest === "") {
      add(`/item/itemgenre/sell-dvd/other/${value}/`);
    } else if (DVD_CATS[prefix] && rest === "") {
      add(`/item/itemgenre/sell-dvd/${DVD_CATS[prefix]}/${value}/`);
    }
  } else if (looksLikeVodSlug) {
    add(`/item/itemgenre/sell-movie/mv-other/${value}/`);
  }
  // 旧作/停售作品（stj / spk / nss / v6 / expd / ss03 等）都在 sell-dvd/other。
  add(`/item/itemgenre/sell-dvd/other/${value}/`);
  return paths;
}

function looksLikeAgeGate(html) {
  const text = String(html ?? "");
  if (/class\s*=\s*["'][^"']*\bitemname\b/i.test(text)) return false;
  if (/class\s*=\s*["'][^"']*\bsearch-li\b/i.test(text)) return false;
  if (/class\s*=\s*["'][^"']*\bitem_page_title\b/i.test(text)) return false;
  return /href\s*=\s*["'][^"']*[?&]entered=true["'][^>]*>\s*ENTER\s*<\/a>/i.test(text);
}

function cleanItemTitle(fragment) {
  const stripped = String(fragment ?? "")
    .replace(
      /<span\b[^>]*class\s*=\s*["'][^"']*(?:item-label|status-preparing|status-discontinued)[^"']*["'][^>]*>[\s\S]*?<\/span>/gi,
      " ",
    )
    .replace(/<\/?span\b[^>]*>/gi, " ");
  return htmlToText(stripped).replace(/^(?:DVD|VOD|準備中|販売終了|廃盤)\s+/i, "").trim();
}

function spanTextByClass(fragment, className) {
  const pattern = new RegExp(
    `<span\\b[^>]*class\\s*=\\s*["'][^"']*\\b${className}\\b[^"']*["'][^>]*>([\\s\\S]*?)<\\/span>`,
    "i",
  );
  const match = pattern.exec(String(fragment ?? ""));
  return match ? htmlToText(match[1]) : "";
}

function parseDateParts(year, month, day) {
  const y = Number(year);
  const m = Number(month);
  const d = Number(day);
  if (!(y >= 1900 && y <= 2200) || m < 1 || m > 12 || d < 1 || d > 31) return null;
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return null;
  return `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

function parseDateText(text) {
  const normalized = String(text ?? "").normalize("NFKC");
  const match = /(\d{4})\s*[年/.-]\s*(\d{1,2})\s*[月/.-]\s*(\d{1,2})\s*日?/.exec(normalized);
  return match ? parseDateParts(match[1], match[2], match[3]) : null;
}

function parseClockRuntime(text) {
  const normalized = String(text ?? "").normalize("NFKC");
  const clock = /(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?/.exec(normalized);
  if (clock) {
    let seconds;
    if (clock[3] !== undefined) seconds = Number(clock[1]) * 3600 + Number(clock[2]) * 60 + Number(clock[3]);
    else seconds = Number(clock[1]) * 60 + Number(clock[2]);
    if (seconds > 0) return Math.floor(seconds / 60) || 1;
  }
  const minutes = /(\d+)\s*分/.exec(normalized);
  return minutes ? Number(minutes[1]) || null : null;
}

function parseVodSpec(article) {
  const table = /<table\b[^>]*class\s*=\s*["'][^"']*\bvod-spec-table\b[^"']*["'][^>]*>([\s\S]*?)<\/table>/i.exec(article);
  if (!table) return { headers: [], values: [], map: {} };
  const headers = [...table[1].matchAll(/<th\b[^>]*>([\s\S]*?)<\/th>/gi)].map((match) => htmlToText(match[1]));
  const tbody = /<tbody\b[^>]*>([\s\S]*?)<\/tbody>/i.exec(table[1]);
  const row = tbody ? /<tr\b[^>]*>([\s\S]*?)<\/tr>/i.exec(tbody[1]) : null;
  const values = row
    ? [...row[1].matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map((match) => htmlToText(match[1]))
    : [];
  const map = {};
  headers.forEach((header, index) => {
    if (header) map[header] = values[index] ?? "";
  });
  return { headers, values, map };
}

function extractArticle(html) {
  const match = /<article\b[^>]*>([\s\S]*?)<\/article>/i.exec(String(html ?? ""));
  return match ? match[0] : "";
}

function extractDetailGallery(html, article, baseUrl) {
  let coverUrl = "";
  const mainBlock = /<div\b[^>]*class\s*=\s*["'][^"']*\bitemimg\b[^"']*["'][^>]*>([\s\S]*?)<\/div>/i.exec(article);
  if (mainBlock) {
    const anchor = /<a\b[^>]*href\s*=\s*["']([^"']+)["'][^>]*>/i.exec(mainBlock[1]);
    if (anchor) coverUrl = resolveHttpUrl(anchor[1], baseUrl);
    if (coverUrl && !isImageUrl(coverUrl)) coverUrl = "";
    if (!coverUrl) {
      const img = /<img\b([^>]*)>/i.exec(mainBlock[1]);
      if (img) {
        const src =
          getAttribute(img[1], "data-src") || getAttribute(img[1], "data-original") || getAttribute(img[1], "src");
        coverUrl = resolveHttpUrl(src, baseUrl);
      }
    }
  }
  if (!coverUrl) {
    const og =
      /<meta\b[^>]*(?:property|name)\s*=\s*["']og:image["'][^>]*content\s*=\s*["']([^"']+)["']/i.exec(html) ||
      /<meta\b[^>]*content\s*=\s*["']([^"']+)["'][^>]*(?:property|name)\s*=\s*["']og:image["']/i.exec(html);
    if (og) coverUrl = resolveHttpUrl(decodeEntities(og[1]), baseUrl);
  }

  const sampleImages = [];
  const subBlock = /<div\b[^>]*class\s*=\s*["'][^"']*\bitemsubimg\b[^"']*["'][^>]*>([\s\S]*?)<\/div>/i.exec(article);
  if (subBlock) {
    const anchorRe = /<a\b[^>]*href\s*=\s*["']([^"']+)["'][^>]*>/gi;
    let match;
    while ((match = anchorRe.exec(subBlock[1])) !== null) {
      const url = resolveHttpUrl(match[1], baseUrl);
      if (!url || url === coverUrl) continue;
      if (!isImageUrl(url) && !/\/wp-content\/uploads\//i.test(url)) continue;
      pushUnique(sampleImages, url);
    }
  }
  return { coverUrl, sampleImages };
}

function parseSearchHtml(html, baseUrl) {
  const text = String(html ?? "");
  const startMarker = /<div\b[^>]*class\s*=\s*["'][^"']*\bsearch-li\b[^"']*["'][^>]*>/i.exec(text);
  if (!startMarker) return [];
  const start = startMarker.index + startMarker[0].length;
  let end = text.indexOf("</div><!-- .search-li -->", start);
  if (end < 0) end = text.indexOf('<div class="pagination_wrapper"', start);
  if (end < 0) end = text.indexOf("</section>", start);
  if (end < 0) end = text.length;
  const region = text.slice(start, end);

  const works = [];
  const seen = new Set();
  const articleRe = /<article\b[^>]*>([\s\S]*?)<\/article>/gi;
  let articleMatch;
  while ((articleMatch = articleRe.exec(region)) !== null) {
    const article = articleMatch[0];
    const link = /href\s*=\s*["']([^"']*\/item\/[^"']+)["']/i.exec(article);
    if (!link) continue;
    const href = decodeEntities(link[1]);
    const url = safeUrl(href, baseUrl);
    if (!url || !/\/item\/itemgenre\//i.test(url.pathname)) continue;
    const item = parseItemPath(url.pathname);
    if (!item || !SLUG_RE.test(item.slug) || seen.has(item.slug)) continue;

    const nameBlock = /<div\b[^>]*class\s*=\s*["'][^"']*\bitemname\b[^"']*["'][^>]*>([\s\S]*?)<\/div>/i.exec(article);
    const nameHtml = nameBlock ? nameBlock[1] : article;
    const label = spanTextByClass(nameHtml, "item-label");
    const status =
      spanTextByClass(nameHtml, "status-preparing") || spanTextByClass(nameHtml, "status-discontinued");
    let title = cleanItemTitle(nameHtml);
    if (!title) title = cleanItemTitle(article);

    const img = /<img\b([^>]*)>/i.exec(article);
    let coverUrl = "";
    if (img) {
      const src =
        getAttribute(img[1], "data-src") || getAttribute(img[1], "data-original") || getAttribute(img[1], "src");
      coverUrl = resolveHttpUrl(src, baseUrl);
    }
    if (!title) continue;

    seen.add(item.slug);
    works.push({
      source: info.id,
      externalId: item.slug,
      sourceUrl: url.href,
      code: normalizeCode(item.slug),
      title,
      originalTitle: title,
      plot: "",
      releaseDate: null,
      runtime: null,
      studio: "",
      label: "",
      series: SERIES_BY_CATEGORY[item.cat] || "",
      director: "",
      rating: null,
      coverUrl,
      fanartUrl: "",
      sampleImages: [],
      actors: [],
      tags: [],
      raw: { slug: item.slug, listing: "search", category: item.cat, mediaType: label, status },
    });
  }
  return works;
}

function parseDetailHtml(html, { slug, path, cat, baseUrl }) {
  const article = extractArticle(html);
  if (!article) return null;
  const h1 = /<h1\b[^>]*class\s*=\s*["'][^"']*\bitem_page_title\b[^"']*["'][^>]*>([\s\S]*?)<\/h1>/i.exec(article);
  if (!h1) return null;
  const title = cleanItemTitle(h1[1]);
  if (!title) return null;

  let mediaType = spanTextByClass(h1[1], "item-label");
  const statusText = spanTextByClass(h1[1], "status-preparing") || spanTextByClass(h1[1], "status-discontinued");

  const h2 = /<h2\b[^>]*class\s*=\s*["'][^"']*\bitem-name\b[^"']*["'][^>]*>([\s\S]*?)<\/h2>/i.exec(article);
  const itemName = h2 ? htmlToText(h2[1]) : "";
  if (!mediaType) {
    const typeMatch = /^【(DVD|VOD)】/.exec(itemName);
    if (typeMatch) mediaType = typeMatch[1];
  }
  const itemCodeBlock = /<div\b[^>]*class\s*=\s*["'][^"']*\bitemcode\b[^"']*["'][^>]*>([\s\S]*?)<\/div>/i.exec(article);
  const itemCode = itemCodeBlock ? htmlToText(itemCodeBlock[1]).replace(/^[［\[【]+|[］\]】]+$/g, "").trim() : "";

  let category = cat || "";
  if (!category) {
    const articleClass = /<article\b[^>]*class\s*=\s*["']([^"']*)["']/i.exec(article);
    if (articleClass) {
      const classes = articleClass[1].split(/\s+/);
      category = classes.find((name) => Object.prototype.hasOwnProperty.call(SERIES_BY_CATEGORY, name)) || "";
    }
  }

  const descBlock = /<div\b[^>]*class\s*=\s*["'][^"']*\bitem-description\b[^"']*["'][^>]*>([\s\S]*?)<\/div>/i.exec(article);
  let plot = descBlock ? htmlToParagraphs(descBlock[1]) : "";
  let runtime = null;
  const runtimeMatch = /[<＜]\s*収録時間\s*[:：]\s*(\d+)\s*(?:min|分)\s*[>＞]/i.exec(plot);
  if (runtimeMatch) runtime = Number(runtimeMatch[1]) || null;
  if (plot) {
    plot = plot
      .split("\n")
      .filter((line) => !/^[<＜]?\s*収録時間\s*[:：]\s*\d+\s*(?:min|分)\s*[>＞]?\s*$/i.test(line.trim()))
      .join("\n")
      .trim();
  }

  const spec = parseVodSpec(article);
  const releaseText = spec.map["発売日"] || "";
  let releaseDate = parseDateText(releaseText);
  if (!runtime) {
    runtime = parseClockRuntime(spec.map["再生時間"] || "") || parseClockRuntime(releaseText);
  }
  if (!releaseDate && releaseText) releaseDate = parseDateText(releaseText);
  if (!releaseDate) {
    const text = htmlToText(article).normalize("NFKC");
    const dateMatch = /発売日\s*[:：]?\s*(\d{4})[年/.-](\d{1,2})[月/.-](\d{1,2})/.exec(text);
    if (dateMatch) releaseDate = parseDateParts(dateMatch[1], dateMatch[2], dateMatch[3]);
  }

  const priceBlock = /<div\b[^>]*class\s*=\s*["'][^"']*\bfield_price\b[^"']*["'][^>]*>([\s\S]*?)<\/div>/i.exec(article);
  const priceText = priceBlock ? htmlToText(priceBlock[1]) : "";
  const stockBlock = /<div\b[^>]*class\s*=\s*["'][^"']*\bzaikostatus\b[^"']*["'][^>]*>([\s\S]*?)<\/div>/i.exec(article);
  const stock = stockBlock ? htmlToText(stockBlock[1]).replace(/^在庫状態\s*[:：]\s*/, "") : "";

  const gallery = extractDetailGallery(html, article, baseUrl);
  const series = SERIES_BY_CATEGORY[category] || "";
  const missingFields = [];
  if (!releaseDate) missingFields.push("releaseDate");
  if (!runtime) missingFields.push("runtime");
  if (!series) missingFields.push("series");
  missingFields.push("actors", "tags", "director");

  const raw = {
    slug,
    listing: "detail",
    category,
    mediaType,
    status: statusText,
    itemName,
    itemCode,
    priceText,
    stock,
    releaseDateText: releaseText,
    actorsPublished: false,
    tagsPublished: false,
    missingFields,
  };
  if (/^\d{4}\s*年?$/.test(String(releaseText).trim())) raw.releaseYear = String(releaseText).replace(/[^\d]/g, "");
  if (spec.headers.length) raw.vodSpec = { headers: spec.headers, values: spec.values };

  const sourceUrl = detailUrlFor(path, baseUrl);
  return {
    source: info.id,
    externalId: slug,
    sourceUrl,
    code: normalizeCode(slug),
    title,
    originalTitle: title,
    plot,
    releaseDate,
    runtime,
    studio: "FIELD EXPRESS",
    label: "ACTIVE",
    series,
    director: "",
    rating: null,
    coverUrl: gallery.coverUrl,
    fanartUrl: gallery.sampleImages[0] || "",
    sampleImages: gallery.sampleImages,
    actors: [],
    tags: [],
    raw,
  };
}

function parseDetailRef(ref, baseUrl) {
  let value = ref;
  if (value && typeof value === "object") value = value.sourceUrl || value.externalId || value.url || "";
  if (typeof value !== "string") throw new TypeError("FIELD EXPRESS 需要作品编号或详情页 URL 字符串");
  const trimmed = value.trim();
  if (!trimmed) throw new Error("FIELD EXPRESS 需要作品编号或详情页 URL");

  const looksLikeUrl =
    /^[a-z][a-z0-9+.-]*:/i.test(trimmed) || trimmed.startsWith("/") || /\/item\/itemgenre\//i.test(trimmed);
  if (looksLikeUrl) {
    const url = safeUrl(trimmed, baseUrl);
    if (!url) throw new Error(`无效的 FIELD EXPRESS 详情页 URL：${trimmed}`);
    if (!supportsUrl(url.href)) {
      throw new Error("仅支持 field1.co.jp / www.field1.co.jp 域名的 FIELD EXPRESS 详情页");
    }
    const item = parseItemPath(url.pathname);
    if (!item) throw new Error("仅支持 /item/itemgenre/<类别>/<分类>/<slug>/ 作品详情页 URL");
    if (!SLUG_RE.test(item.slug)) throw new Error(`无效的 FIELD EXPRESS 作品 slug：${item.slug}`);
    return { slug: item.slug, path: url.pathname, raw: trimmed };
  }

  const slug = slugFromCode(trimmed);
  if (!SLUG_RE.test(slug)) throw new Error(`无效的 FIELD EXPRESS 作品编号：${trimmed}`);
  return { slug, path: "", raw: trimmed };
}

function fold(value) {
  return String(value ?? "").normalize("NFKC").trim().toLowerCase();
}

function compact(value) {
  return fold(value).replace(/[^\p{L}\p{N}]+/gu, "");
}

function codeKey(value) {
  return normalizeCode(value).replace(/[^A-Z0-9]/g, "");
}

function relevanceScore(work, query) {
  const q = fold(query);
  const qCompact = compact(query);
  if (!qCompact) return 0;
  const qKey = codeKey(query);
  const wKey = codeKey(work.code || work.externalId);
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

function rankWorks(works, query) {
  return works
    .map((work, index) => ({ work, index, score: relevanceScore(work, query) }))
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map((entry) => entry.work);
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
  if (!Number.isFinite(delayMs) || delayMs < 0) throw new RangeError("FIELD EXPRESS 的 delayMs 必须是非负数字");
  const timeoutMs = opts.timeoutMs === undefined ? DEFAULT_TIMEOUT_MS : Number(opts.timeoutMs);
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) throw new RangeError("FIELD EXPRESS 的 timeoutMs 必须是正数");
  const fetchImpl = opts.fetchImpl === undefined ? globalThis.fetch : opts.fetchImpl;
  if (typeof fetchImpl !== "function") throw new TypeError("FIELD EXPRESS 需要可用的 fetchImpl");
  const userAgent = opts.userAgent === undefined || opts.userAgent === null ? DEFAULT_USER_AGENT : String(opts.userAgent);
  const cache =
    opts.cache && typeof opts.cache.get === "function" && typeof opts.cache.set === "function" ? opts.cache : new Map();

  const cacheKey = (kind, id) => `field1:${baseUrl}:${kind}:${id}`;
  let queue = Promise.resolve();
  let lastFinishedAt = null;

  function scheduled(fn) {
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
        },
        redirect: "follow",
        signal: AbortSignal.timeout(timeoutMs),
        timeoutSec: Math.max(3, Math.ceil(timeoutMs / 1000)),
      });
      if (!response) throw new Error("FIELD EXPRESS 请求失败：响应无效");
      const status = Number(response.status || 0);
      if (response.ok === false || (status && (status < 200 || status >= 300))) {
        const detail = response.statusText ? ` ${response.statusText}` : "";
        const error = new Error(`FIELD EXPRESS 请求失败：HTTP ${status}${detail}`);
        error.status = status;
        throw error;
      }
      const contentType =
        response.headers && typeof response.headers.get === "function" ? response.headers.get("content-type") || "" : "";
      if (typeof response.arrayBuffer === "function") {
        const bytes = new Uint8Array(await response.arrayBuffer());
        return decodeHtmlBytes(bytes, contentType);
      }
      if (typeof response.text === "function") return await response.text();
      throw new Error("FIELD EXPRESS 请求失败：响应无效");
    });
  }

  async function requestHtml(url) {
    let html = await request(url);
    if (looksLikeAgeGate(html)) {
      const next = new URL(url);
      next.searchParams.set("entered", "true");
      html = await request(next.href);
      if (looksLikeAgeGate(html)) {
        throw new Error("FIELD EXPRESS 仍停留在年龄确认页，未取得公开作品内容");
      }
    }
    return html;
  }

  function readCache(key) {
    const cached = cache.get(key);
    return cached === undefined ? undefined : cached;
  }

  async function loadSearch(keyword) {
    const key = cacheKey("search", keyword);
    const cached = readCache(key);
    if (Array.isArray(cached)) return structuredClone(cached);
    const html = await requestHtml(searchUrlFor(keyword, baseUrl));
    const items = parseSearchHtml(html, baseUrl);
    cache.set(key, items);
    return structuredClone(items);
  }

  async function loadDetail(parsed) {
    const slug = parsed.slug;
    const key = cacheKey("detail", slug);
    const cached = readCache(key);
    if (cached) return structuredClone(cached);

    const candidates = [];
    if (parsed.path) candidates.push(parsed.path);
    else for (const pathname of candidatePathsForSlug(slug)) candidates.push(pathname);

    let fetchFailure = null;
    for (const pathname of candidates) {
      const item = parseItemPath(pathname);
      const category = item ? item.cat : "";
      const url = detailUrlFor(pathname, baseUrl);
      let html;
      try {
        html = await requestHtml(url);
      } catch (error) {
        if (error && error.status === 404) {
          fetchFailure = error;
          continue;
        }
        throw error;
      }
      const work = parseDetailHtml(html, { slug, path: pathname, cat: category, baseUrl });
      if (!work) {
        fetchFailure = new Error(`FIELD EXPRESS 详情页无法识别：${pathname}`);
        continue;
      }
      cache.set(key, work);
      return structuredClone(work);
    }

    const error = new Error(`FIELD EXPRESS 未找到作品：${parsed.raw || slug}`);
    error.status = 404;
    error.code = "FIELD1_NOT_FOUND";
    if (fetchFailure && fetchFailure.status && fetchFailure.status !== 404) error.cause = fetchFailure;
    throw error;
  }

  async function fetchDetail(ref) {
    const parsed = parseDetailRef(ref, baseUrl);
    return loadDetail(parsed);
  }

  async function search(query, searchOptions = {}) {
    const keyword = collapseWhitespace(query === undefined || query === null ? "" : String(query));
    const max = normalizeLimit(searchOptions && searchOptions.limit !== undefined ? searchOptions.limit : 8);
    if (!keyword || max === 0) return [];

    // 站内搜索不索引 slug；纯番号输入先按 slug 模式直连详情，失败再退回站内搜索。
    if (looksLikeSiteCode(keyword)) {
      try {
        const work = await loadDetail({ slug: slugFromCode(keyword), path: "", raw: keyword });
        return [work];
      } catch (error) {
        if (!error || (error.status !== 404 && error.code !== "FIELD1_NOT_FOUND")) throw error;
      }
    }

    const summaries = await loadSearch(keyword);
    const top = rankWorks(summaries, keyword).slice(0, max);
    const works = [];
    for (const summary of top) {
      try {
        const item = parseItemPath(new URL(summary.sourceUrl).pathname);
        const work = await loadDetail({
          slug: summary.externalId,
          path: item ? new URL(summary.sourceUrl).pathname : "",
          raw: summary.externalId,
        });
        works.push(work);
      } catch (error) {
        // 详情抓取失败时保留搜索页真实线索，不编造字段。
        const fallback = structuredClone(summary);
        fallback.raw.detailError = String(error && error.message ? error.message : error);
        works.push(fallback);
      }
    }
    return works;
  }

  return { info, supportsUrl, search, fetchDetail };
}
