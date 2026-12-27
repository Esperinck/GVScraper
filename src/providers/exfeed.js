// EXFEED（exfeed.jp）官方站适配器。仅使用 Node 内置能力。
//
// 实测路由（2026-12 探测）：
// - 入口 https://exfeed.jp/ 是年龄确认页（约 2KB）；带公开 cookie `exfeed_age_ck=1`
//   直接进入站内（约 21KB），无需会员登录。www.exfeed.jp 同样可用。
// - 搜索：GET /product?type=search&kwd=<关键词>；翻页追加 &go=<0 起的页码>。
// - 列表：GET /product（可带 ?label= / ?genre= / ?go=）。
// - 详情：GET /datail?pid=<32 位十六进制>（站内路由拼写是 datail，不是 detail）。
// - 详情页公开：标题、品番、发售日、简介、シリーズ、カテゴリー、収録分数、
//   封面与剧照。演员、监督、独立厂牌字段页面未公开，保持空值并在 raw 标注。

export const info = Object.freeze({
  id: "exfeed",
  name: "EXFEED",
  homepage: "https://exfeed.jp/",
  description:
    "EXFEED（エクスフィード）官方 DVD 通贩/配信站：入口为年龄确认页，适配器携带公开年龄确认 cookie 进入；按番号或关键词搜索公开作品页，解析标题、品番、发售日、系列、类别、简介、封面与剧照。",
  mode: "按需查询",
  kind: "official",
  hosts: Object.freeze(["exfeed.jp", "www.exfeed.jp"]),
  // 实测自多个 label 列表的详情页：EXSD（通常作品）、EXORHD（HD 再版/配信）。
  codePrefixes: Object.freeze(["EXSD", "EXORHD"]),
  titleKeywords: Object.freeze(["EXFEED", "エクスフィード", "EXSD", "EXORHD"]),
});

const DEFAULT_BASE_URL = "https://exfeed.jp";
const DEFAULT_DELAY_MS = 900;
const DEFAULT_TIMEOUT_MS = 30000;
const DEFAULT_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const AGE_COOKIE = "exfeed_age_ck=1";
const ALLOWED_HOSTS = new Set(info.hosts);
const PID_RE = /^[a-f0-9]{16,64}$/i;
const CODE_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{1,31}$/;
const SALES_SUFFIX_RE = /[_-](?:DVD|BLU-?RAY|BD|DL|DOWNLOAD|WEB|RENTAL)$/i;
const PAGE_SIZE = 40;
const MAX_PAGES = 3;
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

// 简介等块级文本：保留 <br> 换行，其余空白折叠。
function htmlFragmentToText(fragment) {
  let text = String(fragment ?? "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, "");
  text = text.replace(/<br\b[^>]*>/gi, "\n").replace(/<\/(?:p|div|li)\s*>/gi, "\n").replace(/<[^>]*>/g, "");
  text = decodeEntities(text)
    .replace(/\u00a0/g, " ")
    .replace(/[\u200b-\u200d\ufeff]/g, "");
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

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** 番号归一：NFKC、大写、去括号与销售后缀，保留站内连字符写法。 */
export function normalizeCode(value) {
  let code = String(value ?? "").normalize("NFKC").trim();
  code = code.replace(/^[\[【「『(（]+|[\]】」』)）]+$/g, "");
  code = code.replace(/[\s\u3000]+/g, "");
  while (SALES_SUFFIX_RE.test(code)) code = code.replace(SALES_SUFFIX_RE, "");
  return code.toUpperCase();
}

// 把 EXSD244 / exsd-244 / EXSD_244_DVD 归到站内写法 EXSD-244；不像番号时返回空串。
function canonicalCodeQuery(value) {
  let raw = String(value ?? "").normalize("NFKC").trim();
  raw = raw.replace(/^[\[【「『(（]+|[\]】」』)）]+$/g, "");
  raw = raw.replace(/\s+/g, " ");
  while (SALES_SUFFIX_RE.test(raw)) raw = raw.replace(SALES_SUFFIX_RE, "");
  const match = /^([A-Za-z]{2,6})[-_\s]?(\d{1,5})$/.exec(raw.trim());
  if (!match) return "";
  return `${match[1].toUpperCase()}-${match[2]}`;
}

function codeKey(value) {
  return normalizeCode(value).replace(/[^A-Z0-9]/g, "");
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
  const match = /(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})/.exec(text);
  return match ? parseDateParts(match[1], match[2], match[3]) : null;
}

function normalizeLimit(value) {
  if (value === undefined) return 8;
  const number = Number(value);
  if (Number.isNaN(number) || number <= 0) return 0;
  if (!Number.isFinite(number)) return MAX_RESULTS;
  return Math.min(MAX_RESULTS, Math.floor(number));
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

// ---------- 编码 ----------

function normalizeCharsetLabel(label) {
  const value = String(label ?? "")
    .trim()
    .toLowerCase()
    .replace(/^["']+|["']+$/g, "");
  if (!value) return "";
  if (/^(shift[_-]?jis|sjis|x-sjis|ms_kanji|csshiftjis|windows-31j|cp932)$/.test(value)) return "shift_jis";
  if (/^(euc[_-]?jp)$/.test(value)) return "euc-jp";
  if (/^(utf-?8|utf8)$/.test(value)) return "utf-8";
  if (/^(utf-?16le)$/.test(value)) return "utf-16le";
  if (/^(utf-?16be)$/.test(value)) return "utf-16be";
  if (/^(iso-?2022-?jp|iso-?2022-?jp-1)$/.test(value)) return "iso-2022-jp";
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
  throw new Error("EXFEED 请求失败：响应无效");
}

// ---------- 页面解析 ----------

function isAgeGatePage(html) {
  const text = String(html ?? "");
  return /id\s*=\s*["']enterbox["']/i.test(text) && !/datail\?pid=|movieListBox|detailBox/.test(text);
}

function extractListItems(html, baseUrl) {
  const works = [];
  const seen = new Set();
  const itemRe = /<li\b[^>]*class\s*=\s*["'][^"']*\bmovieListBox\b[^"']*["'][^>]*>([\s\S]*?)<\/li>/gi;
  let match;
  while ((match = itemRe.exec(html)) !== null) {
    const inner = match[1];
    const pidMatch = /datail\?pid=([a-f0-9]{16,64})/i.exec(inner);
    if (!pidMatch) continue;
    const pid = pidMatch[1].toLowerCase();
    if (seen.has(pid)) continue;

    const titleMatch = /<h4\b[^>]*class\s*=\s*["'][^"']*\bmovieListBox_movie_tit\b[^"']*["'][^>]*>([\s\S]*?)<\/h4>/i.exec(
      inner,
    );
    const title = titleMatch ? htmlToText(titleMatch[1]) : "";
    if (!title) continue;

    const dateMatch = /<div\b[^>]*class\s*=\s*["'][^"']*\bmovieListBox_movie_date\b[^"']*["'][^>]*>([\s\S]*?)<\/div>/i.exec(
      inner,
    );
    const releaseDate = dateMatch ? parseDateText(dateMatch[1]) : null;

    const imgMatch = /<img\b([^>]*)>/i.exec(inner);
    let src = imgMatch ? getAttribute(imgMatch[1], "src") : "";
    if ((!src || /^data:/i.test(src)) && imgMatch) {
      src = getAttribute(imgMatch[1], "data-src") || getAttribute(imgMatch[1], "data-original");
    }
    const coverUrl = resolveHttpUrl(src, baseUrl);

    let summary = "";
    const textRe = /<div\b[^>]*class\s*=\s*["'][^"']*\bmovieListBox_movie_text\b[^"']*["'][^>]*>([\s\S]*?)<\/div>/gi;
    let textMatch;
    while ((textMatch = textRe.exec(inner)) !== null) {
      const text = htmlToText(textMatch[1]);
      if (text && !/円\s*\(税込\)/.test(text)) {
        summary = text;
        break;
      }
    }
    const priceMatch = /([\d,]+)\s*円\s*\(税込\)/.exec(htmlToText(inner));

    seen.add(pid);
    works.push(
      baseWork({
        externalId: pid,
        sourceUrl: detailUrlFor(pid, baseUrl),
        title,
        originalTitle: title,
        releaseDate,
        studio: "EXFEED",
        coverUrl,
        raw: { pid, listing: "search", summary, price: priceMatch ? `${priceMatch[1]}円(税込)` : "" },
      }),
    );
  }
  return works;
}

function extractInfoTable(html) {
  const box = /<div\b[^>]*class\s*=\s*["'][^"']*\bdetailBox_l_tableBox\b[^"']*["'][^>]*>([\s\S]*?)<\/div>/i.exec(html);
  const rows = new Map();
  if (!box) return rows;
  const rowRe = /<tr\b[^>]*>\s*<th\b[^>]*>([\s\S]*?)<\/th>\s*<td\b[^>]*>([\s\S]*?)<\/td>\s*<\/tr>/gi;
  let match;
  while ((match = rowRe.exec(box[1])) !== null) {
    const label = htmlToText(match[1]).replace(/\s+/g, "");
    if (label && !rows.has(label)) rows.set(label, match[2]);
  }
  return rows;
}

function parseDetailHtml(html, { pid, baseUrl }) {
  const titleMatch = /<h4\b[^>]*class\s*=\s*["'][^"']*\bdetailBox_head_tit\b[^"']*["'][^>]*>([\s\S]*?)<\/h4>/i.exec(html);
  const title = titleMatch ? htmlToText(titleMatch[1]) : "";
  if (!title) {
    if (/見つかりません|該当|エラー|not found/i.test(html)) throw new Error(`EXFEED 未找到作品：pid=${pid}`);
    throw new Error(`EXFEED 详情页无法识别标题：pid=${pid}`);
  }

  const dateBlock = /<div\b[^>]*class\s*=\s*["'][^"']*\bdetailBox_head_date\b[^"']*["'][^>]*>([\s\S]*?)<\/div>/i.exec(html);
  const releaseDate = dateBlock ? parseDateText(dateBlock[1]) : null;

  const codeBlock = /<div\b[^>]*class\s*=\s*["'][^"']*\bdetailBox_l_code\b[^"']*["'][^>]*>([\s\S]*?)<\/div>/i.exec(html);
  const codeLabel = codeBlock ? htmlToText(codeBlock[1]) : "";
  const codeMatch = /品番\s*[:：]?\s*([A-Za-z0-9][A-Za-z0-9._-]*)/.exec(codeLabel.normalize("NFKC"));
  const code = codeMatch ? normalizeCode(codeMatch[1]) : "";

  const descBlock = /<div\b[^>]*class\s*=\s*["'][^"']*\bdetailBox_l_description\b[^"']*["'][^>]*>([\s\S]*?)<\/div>/i.exec(html);
  const plot = descBlock ? htmlFragmentToText(descBlock[1]) : "";

  const priceBlock = /<div\b[^>]*class\s*=\s*["'][^"']*\bdetailBox_l_price\b[^"']*["'][^>]*>[\s\S]*?<strong\b[^>]*>([\s\S]*?)<\/strong>/i.exec(html);
  const price = priceBlock ? htmlToText(priceBlock[1]) : "";

  const table = extractInfoTable(html);
  const series = htmlToText(table.get("シリーズ") || "").replace(/^[\s:：]+/, "");
  const runtimeMatch = /(\d+)\s*分/.exec(htmlToText(table.get("収録分数") || "").normalize("NFKC"));
  const runtime = runtimeMatch ? Number(runtimeMatch[1]) || null : null;

  const tags = [];
  for (const anchor of extractAnchors(table.get("カテゴリー") || "")) {
    const url = safeUrl(anchor.href, baseUrl);
    if (url && url.searchParams.has("genre")) pushUnique(tags, anchor.text);
  }
  if (!tags.length && table.has("カテゴリー")) {
    for (const part of htmlToText(table.get("カテゴリー")).split(/[、,，\/／]+/)) pushUnique(tags, part);
  }

  const mainBlock = /<div\b[^>]*class\s*=\s*["'][^"']*\bdetail_imageMain\b[^"']*["'][^>]*>([\s\S]*?)<\/div>/i.exec(html);
  const mainImg = mainBlock ? /<img\b([^>]*)>/i.exec(mainBlock[1]) : null;
  let coverUrl = mainImg ? resolveHttpUrl(getAttribute(mainImg[1], "src") || getAttribute(mainImg[1], "data-src"), baseUrl) : "";
  if (!coverUrl) {
    const og = /<meta\b[^>]*(?:property|name)\s*=\s*["']og:image["'][^>]*content\s*=\s*["']([^"']+)["']/i.exec(html);
    if (og) coverUrl = resolveHttpUrl(decodeEntities(og[1]), baseUrl);
  }

  const sampleImages = [];
  const thumbRe = /<div\b[^>]*class\s*=\s*["'][^"']*\bdetail_imageThumbBox\b[^"']*["'][^>]*>([\s\S]*?)<\/div>/gi;
  let thumbMatch;
  while ((thumbMatch = thumbRe.exec(html)) !== null) {
    const img = /<img\b([^>]*)>/i.exec(thumbMatch[1]);
    if (!img) continue;
    const src = getAttribute(img[1], "src") || getAttribute(img[1], "data-src") || getAttribute(img[1], "data-original");
    const resolved = resolveHttpUrl(src, baseUrl);
    if (resolved && resolved !== coverUrl) pushUnique(sampleImages, resolved);
  }
  if (!coverUrl && sampleImages.length) coverUrl = sampleImages.shift();

  return baseWork({
    externalId: pid,
    sourceUrl: detailUrlFor(pid, baseUrl),
    code,
    title,
    originalTitle: title,
    plot,
    releaseDate,
    runtime,
    studio: "EXFEED",
    label: "",
    series,
    director: "",
    rating: null,
    coverUrl,
    fanartUrl: sampleImages[0] || "",
    sampleImages,
    actors: [],
    tags,
    raw: {
      pid,
      productCode: code,
      codeLabel,
      price,
      listing: "detail",
      // 页面未公开：演员、监督、独立厂牌、评分；不伪造。
      hiddenFields: "actors,director,label,rating",
      ageGate: `cookie:${AGE_COOKIE}`,
    },
  });
}

// ---------- 路由 ----------

function normalizeBaseUrl(value) {
  const raw = value === undefined || value === null || String(value).trim() === "" ? DEFAULT_BASE_URL : String(value).trim();
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("EXFEED 的 baseUrl 不是有效 URL");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("EXFEED 的 baseUrl 仅支持 http/https");
  }
  url.hash = "";
  url.search = "";
  return url.href.replace(/\/+$/, "");
}

function searchUrlFor(keyword, page, baseUrl) {
  const url = new URL("/product", baseUrl);
  url.searchParams.set("type", "search");
  url.searchParams.set("kwd", keyword);
  if (page > 0) url.searchParams.set("go", String(page));
  return url.href;
}

function detailUrlFor(pid, baseUrl) {
  const url = new URL("/datail", baseUrl);
  url.searchParams.set("pid", pid);
  return url.href;
}

export function supportsUrl(url) {
  if (typeof url !== "string" && !(url instanceof URL)) return false;
  const parsed = safeUrl(String(url).trim(), undefined);
  if (!parsed || (parsed.protocol !== "http:" && parsed.protocol !== "https:")) return false;
  if (parsed.username || parsed.password) return false;
  return ALLOWED_HOSTS.has(parsed.hostname.toLowerCase());
}

function parseDetailRef(ref, baseUrl) {
  let value = ref;
  if (value && typeof value === "object") value = value.sourceUrl || value.externalId || value.url || "";
  if (typeof value !== "string") throw new TypeError("EXFEED 需要作品 pid、番号或详情页 URL 字符串");
  let trimmed = value.trim();
  if (!trimmed) throw new Error("EXFEED 需要作品 pid、番号或详情页 URL");
  if (/^exfeed:/i.test(trimmed)) trimmed = trimmed.replace(/^exfeed:/i, "").trim();

  const looksLikeUrl =
    /^[a-z][a-z0-9+.-]*:/i.test(trimmed) ||
    trimmed.startsWith("/") ||
    trimmed.includes("datail") ||
    trimmed.includes("pid=");
  if (looksLikeUrl) {
    const url = safeUrl(trimmed, baseUrl);
    if (!url) throw new Error(`无效的 EXFEED 详情页 URL：${trimmed}`);
    if (!supportsUrl(url.href)) throw new Error("仅支持 exfeed.jp / www.exfeed.jp 域名的 EXFEED 详情页");
    if (!/^\/datail$/i.test(url.pathname)) throw new Error("仅支持 /datail?pid=… 作品详情页 URL");
    const pid = String(url.searchParams.get("pid") ?? "").trim();
    if (!PID_RE.test(pid)) throw new Error("EXFEED 详情页 URL 缺少有效的 pid 参数");
    return { pid: pid.toLowerCase(), code: "" };
  }
  if (PID_RE.test(trimmed)) return { pid: trimmed.toLowerCase(), code: "" };

  const code = canonicalCodeQuery(trimmed) || normalizeCode(trimmed);
  if (!CODE_RE.test(code)) throw new Error(`无效的 EXFEED 作品引用：${value}`);
  return { pid: "", code };
}

// ---------- 排序 ----------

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
  const code = fold(work.code || work.externalId);
  const codeCompact = compact(code);
  const title = fold(work.title);
  const titleCompact = compact(work.title);
  let score = 0;

  if (code && (q === code || (qCompact && codeCompact === qCompact))) score += 1200;
  else if (qCompact && codeCompact.startsWith(qCompact)) score += 600;
  else if (qCompact.length >= 4 && codeCompact.includes(qCompact)) score += 180;

  if (title) {
    if (title === q || (qCompact && titleCompact === qCompact)) score += 1000;
    else if (title.startsWith(q) || (qCompact && titleCompact.startsWith(qCompact))) score += 750;
    else if (title.includes(q) || (qCompact && titleCompact.includes(qCompact))) score += 550;
  }

  const tokens = q.split(/\s+/).filter((token) => compact(token));
  if (tokens.length > 1) {
    for (const token of tokens) {
      const tokenCompact = compact(token);
      if (!tokenCompact || tokenCompact === qCompact) continue;
      if (title.includes(token) || titleCompact.includes(tokenCompact)) score += 120;
      else if (tokenCompact.length >= 3 && codeCompact.includes(tokenCompact)) score += 60;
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

// ---------- Provider ----------

export function createProvider(options = {}) {
  const opts = options && typeof options === "object" ? options : {};
  const baseUrl = normalizeBaseUrl(opts.baseUrl);
  const delayMs = opts.delayMs === undefined ? DEFAULT_DELAY_MS : Number(opts.delayMs);
  if (!Number.isFinite(delayMs) || delayMs < 0) throw new RangeError("EXFEED 的 delayMs 必须是非负数字");
  const timeoutMs = opts.timeoutMs === undefined ? DEFAULT_TIMEOUT_MS : Number(opts.timeoutMs);
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) throw new RangeError("EXFEED 的 timeoutMs 必须是正数");
  const fetchImpl = opts.fetchImpl === undefined ? globalThis.fetch : opts.fetchImpl;
  if (typeof fetchImpl !== "function") throw new TypeError("EXFEED 需要可用的 fetchImpl");
  const userAgent = opts.userAgent === undefined || opts.userAgent === null ? DEFAULT_USER_AGENT : String(opts.userAgent);
  const cache =
    opts.cache && typeof opts.cache.get === "function" && typeof opts.cache.set === "function" ? opts.cache : new Map();

  let queue = Promise.resolve();
  let lastFinishedAt = null;
  const cacheKey = (kind, id) => `exfeed:${baseUrl}:${kind}:${id}`;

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
            // 站内公开年龄确认标记；原站入口为年龄确认页，带上它即返回正常页面。
            Cookie: AGE_COOKIE,
          },
          redirect: "follow",
          signal: AbortSignal.timeout(timeoutMs),
          timeoutSec: Math.max(3, Math.ceil(timeoutMs / 1000)),
        });
        if (!response || (typeof response.text !== "function" && typeof response.arrayBuffer !== "function")) {
          throw new Error("EXFEED 请求失败：响应无效");
        }
        if (
          response.ok === false ||
          (typeof response.status === "number" && (response.status < 200 || response.status >= 300))
        ) {
          const detail = response.statusText ? ` ${response.statusText}` : "";
          const error = new Error(`EXFEED 请求失败：HTTP ${response.status}${detail}`);
          error.status = response.status;
          throw error;
        }
        const html = await readHtml(response);
        if (isAgeGatePage(html)) {
          const error = new Error("EXFEED 被年龄确认页拦截：公开确认 cookie exfeed_age_ck=1 未生效");
          error.code = "EXFEED_AGE_GATE";
          throw error;
        }
        return html;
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

  async function loadList(keyword, max) {
    const pages = Math.min(MAX_PAGES, Math.max(1, Math.ceil(max / PAGE_SIZE)));
    const all = [];
    const seen = new Set();
    for (let page = 0; page < pages; page += 1) {
      const key = cacheKey("list", `${keyword}:${page}`);
      let items = cache.get(key);
      if (!Array.isArray(items)) {
        const html = await request(searchUrlFor(keyword, page, baseUrl));
        items = extractListItems(html, baseUrl);
        cache.set(key, items);
      }
      let added = 0;
      for (const item of items) {
        if (seen.has(item.externalId)) continue;
        seen.add(item.externalId);
        all.push(item);
        added += 1;
      }
      // 空页、重复页或不满一页都表示没有更多结果。
      if (!items.length || added === 0 || items.length < PAGE_SIZE) break;
    }
    return all;
  }

  async function fetchDetailInternal(pid) {
    const key = cacheKey("detail", pid);
    const cached = cache.get(key);
    if (cached) return cloneWork(cached);
    const html = await request(detailUrlFor(pid, baseUrl));
    const work = parseDetailHtml(html, { pid, baseUrl });
    cache.set(key, work);
    return cloneWork(work);
  }

  async function fetchDetail(ref) {
    const parsed = parseDetailRef(ref, baseUrl);
    if (parsed.pid) return fetchDetailInternal(parsed.pid);

    const code = parsed.code;
    const codeCacheKey = cacheKey("code", codeKey(code));
    const cached = cache.get(codeCacheKey);
    if (cached) return cloneWork(cached);

    const candidates = await loadList(canonicalCodeQuery(code) || code, 4);
    for (const candidate of candidates.slice(0, 10)) {
      let work;
      try {
        work = await fetchDetailInternal(candidate.externalId);
      } catch {
        continue;
      }
      if (codeKey(work.code) === codeKey(code)) {
        cache.set(codeCacheKey, work);
        return cloneWork(work);
      }
    }
    throw new Error(`EXFEED 未找到作品：${code}`);
  }

  async function searchByCode(codeQuery, originalKeyword, max) {
    let candidates = await loadList(codeQuery, 8);
    if (!candidates.length && originalKeyword !== codeQuery) {
      candidates = await loadList(originalKeyword, 8);
    }
    if (!candidates.length) return [];
    const works = [];
    for (const candidate of candidates.slice(0, 10)) {
      let detail;
      try {
        detail = await fetchDetailInternal(candidate.externalId);
      } catch {
        continue;
      }
      if (codeKey(detail.code) === codeKey(codeQuery)) works.push(detail);
      if (works.length >= max) break;
    }
    return works;
  }

  async function searchByKeyword(keyword, max) {
    const candidates = await loadList(keyword, max);
    if (!candidates.length) return [];
    const top = rankWorks(candidates, keyword).slice(0, max);
    const works = [];
    for (const summary of top) {
      try {
        // 补全品番、简介、系列、类别与剧照；详情失败时保留搜索页真实线索。
        works.push(await fetchDetailInternal(summary.externalId));
      } catch (error) {
        const fallback = cloneWork(summary);
        fallback.raw.detailError = String(error && error.message ? error.message : error);
        works.push(fallback);
      }
    }
    return works;
  }

  async function search(query, searchOptions = {}) {
    const keyword = collapseWhitespace(query === undefined || query === null ? "" : String(query));
    const max = normalizeLimit(searchOptions && searchOptions.limit !== undefined ? searchOptions.limit : 8);
    if (!keyword || max === 0) return [];

    const codeQuery = canonicalCodeQuery(keyword);
    if (codeQuery) {
      const byCode = await searchByCode(codeQuery, keyword, max);
      if (byCode.length) return byCode;
    }
    return searchByKeyword(keyword, max);
  }

  return { info, supportsUrl, search, fetchDetail };
}
