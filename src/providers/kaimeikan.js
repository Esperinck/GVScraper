// 海鳴館（KAIMEIKAN）官网公开页面适配器。仅使用 Node 内置能力。
//
// 站点实况（2026-12 探测）：
// - https://www.kaimeikan.co.jp/ 是 1998 年风格的静态站（Shift_JIS / CP932），
//   首页只有年龄说明与一道门（index2.html），不需要 cookie、没有登录或 CAPTCHA。
// - 无站内搜索 / CGI。公开目录：
//     /video/index.html               SAMSON ビデオ全作品表（标题 / モデル年齢 / 収録時間 / 価格）
//     /homan/video/homanvideolist01.html  豊漫ビデオ作品表
//   目录行链接两种形式：href="DVD613.html" / href="dvd_S_1117.html"，
//   或旧式 onClick="MM_openBrWindow('DVD439.html', ...)"。
// - 详情页：/video/DVD613.html、/video/dvd_S_1117.html、/homan/video/homanvideo80.html。
//   详情页只有：一张封面图、品牌、标题、时长、价格、简介。演员名、发行日、系列、
//   导演、评分与多张样例图在公开页面上并不存在，字段留空并在 raw.unavailableFields 标注。
// 因此 search 采用“按番号直查详情 / 本地目录按标题关键词过滤后再补详情”的策略。

export const info = Object.freeze({
  id: "kaimeikan",
  name: "海鳴館（KAIMEIKAN）",
  homepage: "https://www.kaimeikan.co.jp/",
  description:
    "海鳴館 / サムソンビデオ / 豊漫ビデオ 官方网站的静态作品目录。支持按站内番号（DVD613、S_1117、H_305、HOMANVIDEO80）直查详情，或在公开目录中按标题关键词检索后补全详情；解析标题、番号、时长、简介、封面与价格。演员、发行日、系列与多张样例图未公开，保持为空。",
  mode: "按需查询",
  kind: "official",
  hosts: Object.freeze(["www.kaimeikan.co.jp", "kaimeikan.co.jp"]),
  // 本站番号是自编目录号：DVD###、dvd_S_####、dvd_H_####、homanvideo##。
  // 单字母 S/H 路由很宽，建议 Lead 主要靠 titleKeywords 与显式搜索路由到本站。
  codePrefixes: Object.freeze(["DVD", "HOMANVIDEO"]),
  titleKeywords: Object.freeze(["海鳴館", "KAIMEIKAN", "サムソン", "SAMSON", "豊漫", "HOMAN"]),
});

const DEFAULT_BASE_URL = "https://www.kaimeikan.co.jp";
const DEFAULT_DELAY_MS = 900;
const DEFAULT_TIMEOUT_MS = 30000;
const DEFAULT_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const ALLOWED_HOSTS = new Set(info.hosts);
const MAX_RESULTS = 50;

const ROUTE = Object.freeze({
  videoCatalog: "/video/index.html",
  homanCatalog: "/homan/video/homanvideolist01.html",
});

const CATALOG_SOURCES = Object.freeze([
  { key: "video", path: ROUTE.videoCatalog, brand: "サムソンビデオ" },
  { key: "homan", path: ROUTE.homanCatalog, brand: "豊漫ビデオ" },
]);

const UNAVAILABLE_FIELDS = Object.freeze([
  "actors",
  "releaseDate",
  "series",
  "director",
  "rating",
  "sampleImages",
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
  times: "×",
  divide: "÷",
  yen: "¥",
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
  text = text
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, "")
    .replace(/<br\b[^>]*>/gi, "\n")
    .replace(/<\/p\s*>/gi, "\n\n")
    .replace(/<\/(?:div|li|tr)\s*>/gi, "\n")
    .replace(/<[^>]*>/g, "");
  text = decodeEntities(text).replace(/\u00a0/g, " ").replace(/[\u200b-\u200d\ufeff]/g, "");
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

/** 归一化本站目录号：去销售后缀、去空白、大写；保留下划线。 */
export function normalizeCode(value) {
  let code = String(value ?? "").normalize("NFKC").trim();
  code = code.replace(/^[\[【「『(（]+|[\]】」』)）]+$/g, "");
  code = code.replace(/[\s\u3000]+/g, "");
  code = code.replace(/[_-](?:DVD|BD|BLU-?RAY|DL|DOWNLOAD|WEB|RENTAL)$/i, "");
  return code.toUpperCase();
}

// ---- 番号 / 路径映射 -------------------------------------------------------

function parseProductPath(pathname) {
  const path = String(pathname || "");
  let match = /^\/video\/dvd_([sh])_(\d{1,5})\.html$/i.exec(path);
  if (match) {
    const id = `${match[1].toUpperCase()}_${match[2]}`;
    return { id, path: `/video/dvd_${match[1].toUpperCase()}_${match[2]}.html`, source: "video" };
  }
  match = /^\/video\/(DVD)(\d{1,5})\.html$/i.exec(path);
  if (match) {
    const id = `DVD${match[2]}`;
    return { id, path: `/video/${id}.html`, source: "video" };
  }
  match = /^\/homan\/video\/(homanvideo)(\d{1,3})\.html$/i.exec(path);
  if (match) {
    const id = `HOMANVIDEO${match[2]}`;
    return { id, path: `/homan/video/homanvideo${match[2]}.html`, source: "homan" };
  }
  return null;
}

function urlForId(id, baseUrl) {
  let match = /^DVD(\d{1,5})$/.exec(id);
  if (match) return new URL(`/video/DVD${match[1]}.html`, baseUrl).href;
  match = /^([SH])_(\d{1,5})$/.exec(id);
  if (match) return new URL(`/video/dvd_${match[1]}_${match[2]}.html`, baseUrl).href;
  match = /^HOMANVIDEO(\d{1,3})$/.exec(id);
  if (match) return new URL(`/homan/video/homanvideo${match[1]}.html`, baseUrl).href;
  return "";
}

function idFromStem(stem) {
  const upper = normalizeCode(stem);
  if (/^DVD\d{1,5}$/.test(upper)) return upper;
  let match = /^DVD_([SH])_(\d{1,5})$/.exec(upper);
  if (match) return `${match[1]}_${match[2]}`;
  match = /^([SH])_?(\d{2,5})$/.exec(upper);
  if (match) return `${match[1]}_${match[2]}`;
  match = /^HOMANVIDEO(\d{1,3})$/.exec(upper);
  if (match) return upper;
  return "";
}

/** 把 ref（URL / 站内路径 / externalId / 番号）解析成 { id, url }；失败返回 null。 */
function tryParseRef(ref, baseUrl) {
  let value = ref;
  if (value && typeof value === "object") value = value.sourceUrl || value.externalId || value.url || value.code || "";
  if (typeof value === "number" && Number.isInteger(value) && value > 0) value = String(value);
  if (typeof value !== "string") return null;
  let text = value.trim();
  if (!text) return null;
  text = text.replace(/^kaimeikan:/i, "").trim();

  const looksLikeUrl =
    /^[a-z][a-z0-9+.-]*:/i.test(text) || text.startsWith("/") || /\.html(?:$|[?#])/i.test(text);
  if (looksLikeUrl) {
    const url = safeUrl(text, baseUrl);
    if (!url) return null;
    if (!ALLOWED_HOSTS.has(url.hostname.toLowerCase())) return null;
    const parsed = parseProductPath(url.pathname);
    if (!parsed) return null;
    return { id: parsed.id, url: new URL(parsed.path, baseUrl).href };
  }

  const id = idFromStem(text);
  if (!id) return null;
  const url = urlForId(id, baseUrl);
  return url ? { id, url } : null;
}

// ---- 字符集解码 -----------------------------------------------------------

function normalizeCharset(label) {
  const value = String(label ?? "")
    .toLowerCase()
    .replace(/["'\s]/g, "");
  if (!value) return "";
  if (/^(?:shift_jis|shift-jis|sjis|x-sjis|windows-31j|ms932|cp932)$/.test(value)) return "shift_jis";
  if (/^(?:euc-jp|eucjp)$/.test(value)) return "euc-jp";
  if (/^(?:utf-8|utf8)$/.test(value)) return "utf-8";
  return "";
}

function sniffCharset(bytes) {
  const head = Buffer.from(bytes.subarray(0, 4096)).toString("latin1");
  const meta = /<meta[^>]+charset\s*=\s*["']?\s*([a-z0-9_\-]+)/i.exec(head);
  return meta ? normalizeCharset(meta[1]) : "";
}

/**
 * 按 Content-Type / meta 的 charset 解码；站点多为 Shift_JIS 且响应头不带 charset。
 * 注入的 fetchImpl 若把已解码字符串包成 UTF-8 字节，则优先按严格 UTF-8 识别，避免二次乱码。
 */
function decodeBytes(bytes, contentType) {
  let label = "";
  const fromHeader = /charset\s*=\s*["']?([^;"'\s]+)/i.exec(String(contentType || ""));
  if (fromHeader) label = normalizeCharset(fromHeader[1]);
  if (!label) label = sniffCharset(bytes);

  // 先按严格 UTF-8 试一次：注入的 fetchImpl 可能把已解码字符串包成 UTF-8 字节，
  // 而页面/响应头仍声明 Shift_JIS。真正的日文 Shift_JIS 页面通常过不了严格 UTF-8。
  let strictUtf8 = "";
  try {
    strictUtf8 = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    strictUtf8 = "";
  }
  if (label === "utf-8" && strictUtf8) return strictUtf8;
  if (label && label !== "utf-8" && strictUtf8 && /[^\x00-\x7f]/.test(strictUtf8)) return strictUtf8;

  // 无任何 charset 声明（部分旧页面）：在 Shift_JIS 与 EUC-JP 之间按日文字符命中数择一。
  if (!label) {
    if (strictUtf8) return strictUtf8;
    label = guessJapaneseCharset(bytes);
  }
  try {
    return new TextDecoder(label, { fatal: true }).decode(bytes);
  } catch {
    try {
      return new TextDecoder(label === "shift_jis" ? "euc-jp" : "shift_jis").decode(bytes);
    } catch {
      return new TextDecoder("utf-8").decode(bytes);
    }
  }
}

function guessJapaneseCharset(bytes) {
  const score = (encoding) => {
    let text = "";
    try {
      text = new TextDecoder(encoding).decode(bytes);
    } catch {
      return -1;
    }
    const japanese = (text.match(/[\u3040-\u30ff\u4e00-\u9fff]/g) || []).length;
    const broken = (text.match(/[\ufffd\u0080-\u009f]/g) || []).length;
    return japanese - broken * 10;
  };
  return score("shift_jis") >= score("euc-jp") ? "shift_jis" : "euc-jp";
}

async function readResponseText(response) {
  const contentType =
    response.headers && typeof response.headers.get === "function" ? response.headers.get("content-type") || "" : "";
  if (typeof response.arrayBuffer === "function") {
    const buffer = await response.arrayBuffer();
    return decodeBytes(new Uint8Array(buffer), contentType);
  }
  return await response.text();
}

// ---- 通用作品构造 ---------------------------------------------------------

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
    raw: work.raw && typeof work.raw === "object" ? structuredClone(work.raw) : {},
  };
}

// ---- 目录解析 -------------------------------------------------------------

function productLinkFromCell(cell) {
  const anchor = /<a\b([^>]*)>([\s\S]*?)<\/a>/i.exec(String(cell ?? ""));
  if (!anchor) return null;
  const attrs = anchor[1];
  let href = getAttribute(attrs, "href");
  if (!href || href === "#") {
    // 旧行把 onClick 写在 <a> 里面的 <strong> 上，因此整格搜索弹窗 URL。
    const win = /MM_openBrWindow\(\s*['"]([^'"]+)['"]/i.exec(String(cell ?? ""));
    href = win ? win[1] : "";
  }
  if (!href || href === "#") return null;
  return { href, text: htmlToText(anchor[2]) };
}

function yearAgeCellText(cell) {
  return htmlToText(cell);
}

function catalogRow(cells, pageUrl, brand, sourceKey) {
  const link = productLinkFromCell(cells[0]);
  if (!link) return null;
  // 目录里的相对链接是相对目录页（/video/index.html 等），不是站点根。
  const url = safeUrl(link.href, pageUrl);
  if (!url) return null;
  const parsed = parseProductPath(url.pathname);
  if (!parsed) return null;
  const title = collapseWhitespace(link.text);
  if (!title) return null;
  const runtimeMatch = /(\d{1,3})\s*分/.exec(htmlToText(cells[cells.length - 2]));
  const price = htmlToText(cells[cells.length - 1]);
  const modelAge = cells.length >= 4 ? yearAgeCellText(cells[1]) : "";
  return baseWork({
    externalId: parsed.id,
    sourceUrl: new URL(parsed.path, url.origin).href,
    code: parsed.id,
    title,
    originalTitle: title,
    runtime: runtimeMatch ? Number(runtimeMatch[1]) || null : null,
    studio: brand,
    raw: {
      productCode: parsed.id,
      catalogSource: sourceKey,
      modelAge,
      price,
      status: /販売終了|品切/.test(price) ? "sold_out" : "",
    },
  });
}

function parseCatalogHtml(html, pageUrl, source) {
  const works = [];
  const seen = new Set();
  const rowRe = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi;
  let rowMatch;
  while ((rowMatch = rowRe.exec(html)) !== null) {
    const cells = [];
    const cellRe = /<td\b[^>]*>([\s\S]*?)<\/td>/gi;
    let cellMatch;
    while ((cellMatch = cellRe.exec(rowMatch[1])) !== null) cells.push(cellMatch[1]);
    if (cells.length < 3) continue;
    const work = catalogRow(cells, pageUrl, source.brand, source.key);
    if (!work || seen.has(work.externalId)) continue;
    seen.add(work.externalId);
    works.push(work);
  }
  return works;
}

// ---- 详情解析 -------------------------------------------------------------

function findTableCell(html, attributeTest, textTest) {
  // 逐个扫描 <td ...> 开标签，再切到下一个 </td>；不能用非贪婪 td 配对，
  // 因为详情页info格外面还套着一层无属性的 <td><table>。
  const openRe = /<td\b([^>]*)>/gi;
  const lowerHtml = html.toLowerCase();
  let match;
  let best = "";
  while ((match = openRe.exec(html)) !== null) {
    if (!attributeTest(match[1])) continue;
    const start = openRe.lastIndex;
    const end = lowerHtml.indexOf("</td>", start);
    if (end < 0) continue;
    const content = html.slice(start, end);
    if (textTest && !textTest(htmlToText(content), content)) continue;
    if (content.length > best.length) best = content;
    openRe.lastIndex = end + 5;
  }
  return best;
}

function extractInfoCell(html) {
  const cell = findTableCell(
    html,
    (attrs) => /bgcolor\s*=\s*["']?#dddddd["']?/i.test(attrs),
    (text) => /分/.test(text) && /円|本体価格/.test(text),
  );
  if (cell) return cell;
  // 极旧页面（homanvideo30 一类）没有 #dddddd 信息格。
  const row = /<tr\b[^>]*>[\s\S]*?<font[^>]*>\s*\d{1,3}\s*分\s*<\/font>[\s\S]*?<\/tr>/i.exec(html);
  return row ? row[0] : "";
}

function extractPlotCell(html) {
  // 详情页除简介格外还有「ブックスマルの通信販売で購入する」白底格，
  // 按首次出现的非购物链接白底格取简介。
  const openRe = /<td\b([^>]*)>/gi;
  const lowerHtml = html.toLowerCase();
  let match;
  while ((match = openRe.exec(html)) !== null) {
    if (!/bgcolor\s*=\s*["']?#ffffff["']?/i.test(match[1])) continue;
    const start = openRe.lastIndex;
    const end = lowerHtml.indexOf("</td>", start);
    if (end < 0) continue;
    const content = html.slice(start, end);
    const text = htmlToText(content);
    openRe.lastIndex = end + 5;
    if (!text) continue;
    if (/ブックスマル|通信販売で購入|^CLOSE$/i.test(text)) continue;
    return content;
  }
  return "";
}

function looksLikeNonTitleInfo(text) {
  if (!text) return true;
  if (/^(?:サムソンビデオ|豊漫ビデオ|SAMSON|HOMAN)/i.test(text)) return true;
  if (/^本体価格/.test(text)) return true;
  if (/^DVD\s*\d{1,3}\s*分/.test(text)) return true;
  if (/^\d{1,3}\s*分$/.test(text)) return true;
  if (/^[\d,]+\s*円/.test(text)) return true;
  if (/^価格/.test(text)) return true;
  return false;
}

function extractDetailTitle(html, infoCell) {
  const midashi = /<p\b[^>]*class\s*=\s*["'][^"']*\bko_midashi\b[^"']*["'][^>]*>([\s\S]*?)<\/p>/i.exec(html);
  if (midashi) {
    const span = /<span\b[^>]*class\s*=\s*["'][^"']*\bdvd_midashi\b[^"']*["'][^>]*>([\s\S]*?)<\/span>/i.exec(midashi[1]);
    const spanText = span ? htmlToText(span[1]) : "";
    const restText = htmlToText(span ? midashi[1].replace(span[0], " ") : midashi[1]);
    const title = collapseWhitespace(`${spanText} ${restText}`);
    if (title && !looksLikeNonTitleInfo(title)) return title;
  }

  if (infoCell) {
    const styled = /<span\b[^>]*class\s*=\s*["'][^"']*\bstyle1\b[^"']*["'][^>]*>([\s\S]*?)<\/span>/i.exec(infoCell);
    if (styled) {
      const text = htmlToText(styled[1]);
      if (text) return text;
    }
    const paragraphRe = /<p\b[^>]*>([\s\S]*?)<\/p>/gi;
    let paragraph;
    while ((paragraph = paragraphRe.exec(infoCell)) !== null) {
      const text = htmlToText(paragraph[1]);
      if (!looksLikeNonTitleInfo(text)) return text;
    }
  }

  const titleTag = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  if (titleTag) {
    const text = htmlToText(titleTag[1]);
    if (text && !/^(?:Welcome to KAIMEIKAN|SAMSON VIDEO|HOMAN VIDEO)$/i.test(text)) return text;
  }
  return "";
}

function extractDetailCover(html, pageUrl) {
  const bodyAt = html.search(/<body\b/i);
  const body = bodyAt >= 0 ? html.slice(bodyAt) : html;
  const imgRe = /<img\b([^>]*)>/gi;
  let match;
  while ((match = imgRe.exec(body)) !== null) {
    const src = getAttribute(match[1], "src") || getAttribute(match[1], "data-src");
    if (!src || /^data:/i.test(src)) continue;
    if (/\.gif(?:$|[?#])/i.test(src)) continue;
    const resolved = resolveHttpUrl(src, pageUrl);
    if (resolved) return resolved;
  }
  return "";
}

function parseRuntimeFromText(text) {
  const match = /(?:^|[^\d])(\d{1,3})\s*分/.exec(String(text ?? ""));
  return match ? Number(match[1]) || null : null;
}

function detectBrand(html, infoText, parsed) {
  if (/サムソンビデオ/.test(infoText) || /サムソンビデオ/.test(html)) return "サムソンビデオ";
  if (/豊漫ビデオ/.test(infoText) || /豊漫ビデオ/.test(html)) return "豊漫ビデオ";
  if (/HOMAN\s*VIDEO/i.test(html) || /^HOMANVIDEO/.test(parsed.id)) return "豊漫ビデオ";
  if (/SAMSON\s*VIDEO/i.test(html) || /^DVD|^[SH]_/.test(parsed.id)) return "サムソンビデオ";
  return "";
}

function parseDetailHtml(html, { parsed, baseUrl }) {
  const infoCell = extractInfoCell(html);
  const plotCell = extractPlotCell(html);
  const title = extractDetailTitle(html, infoCell);
  if (!title) throw new Error(`海鳴館详情页无法识别作品：${parsed.id}`);

  const infoText = htmlToText(infoCell);
  // 时长只从信息格/信息格之前取，避免把简介里分集时长（如「39分」）当成总时长。
  let runtime = parseRuntimeFromText(infoText);
  if (runtime === null) {
    const plotAt = plotCell ? html.indexOf(plotCell) : -1;
    runtime = parseRuntimeFromText(htmlToText(plotAt > 0 ? html.slice(0, plotAt) : html));
  }
  const priceMatch = /([\d,]+\s*円(?:\s*（[^）]*）)?)/.exec(infoText);
  const price = priceMatch ? collapseWhitespace(priceMatch[1]) : "";
  const brand = detectBrand(html, infoText, parsed);
  const coverUrl = extractDetailCover(html, parsed.url);
  const plot = plotCell ? htmlToParagraphs(plotCell) : "";

  return baseWork({
    externalId: parsed.id,
    sourceUrl: new URL(parsed.path || new URL(parsed.url).pathname, baseUrl).href,
    code: parsed.id,
    title,
    originalTitle: title,
    plot,
    runtime,
    studio: brand,
    label: "",
    coverUrl,
    raw: {
      productCode: parsed.id,
      brand,
      price,
      pageType: /^HOMANVIDEO/.test(parsed.id) ? "homan_detail" : "video_detail",
      accessRestricted: false,
      unavailableFields: [...UNAVAILABLE_FIELDS],
      unavailableNote: "海鳴館静态页面不公开演员名、发行日、系列、导演、评分与多张样例图",
    },
  });
}

// ---- 检索排序 -------------------------------------------------------------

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
  const title = fold(work.title);
  const titleCompact = compact(work.title);
  const qCode = compact(normalizeCode(query));
  const wCode = compact(work.code);
  let score = 0;

  if (qCode && wCode) {
    if (qCode === wCode) score += 1300;
    else if (qCode.length >= 3 && wCode.startsWith(qCode)) score += 700;
    else if (qCode.length >= 4 && wCode.includes(qCode)) score += 300;
  }
  if (title) {
    if (title === q || (titleCompact && titleCompact === qCompact)) score += 1000;
    else if (title.startsWith(q) || (qCompact && titleCompact.startsWith(qCompact))) score += 760;
    else if (title.includes(q) || (qCompact && titleCompact.includes(qCompact))) score += 560;
  }
  const tokens = q.split(/\s+/).filter((token) => compact(token));
  if (tokens.length > 1) {
    for (const token of tokens) {
      const tokenCompact = compact(token);
      if (!tokenCompact || tokenCompact === qCompact) continue;
      if (wCode === tokenCompact) score += 160;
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
    throw new Error("海鳴館的 baseUrl 不是有效 URL");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("海鳴館的 baseUrl 仅支持 http/https");
  }
  url.hash = "";
  url.search = "";
  return url.href.replace(/\/+$/, "");
}

export function supportsUrl(url) {
  if (typeof url !== "string" && !(url instanceof URL)) return false;
  const parsed = safeUrl(String(url).trim(), undefined);
  if (!parsed) return false;
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
  if (parsed.username || parsed.password) return false;
  return ALLOWED_HOSTS.has(parsed.hostname.toLowerCase());
}

export function createProvider(options = {}) {
  const opts = options && typeof options === "object" ? options : {};
  const baseUrl = normalizeBaseUrl(opts.baseUrl);
  const delayMs = opts.delayMs === undefined ? DEFAULT_DELAY_MS : Number(opts.delayMs);
  if (!Number.isFinite(delayMs) || delayMs < 0) throw new RangeError("海鳴館的 delayMs 必须是非负数字");
  const timeoutMs = opts.timeoutMs === undefined ? DEFAULT_TIMEOUT_MS : Number(opts.timeoutMs);
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) throw new RangeError("海鳴館的 timeoutMs 必须是正数");
  const fetchImpl = opts.fetchImpl === undefined ? globalThis.fetch : opts.fetchImpl;
  if (typeof fetchImpl !== "function") throw new TypeError("海鳴館需要可用的 fetchImpl");
  const userAgent = opts.userAgent === undefined || opts.userAgent === null ? DEFAULT_USER_AGENT : String(opts.userAgent);
  const cache =
    opts.cache && typeof opts.cache.get === "function" && typeof opts.cache.set === "function" ? opts.cache : new Map();

  const cacheKey = (kind, id) => `kaimeikan:${baseUrl}:${kind}:${id}`;
  const inflight = new Map();
  let queue = Promise.resolve();
  let lastFinishedAt = null;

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
        if (!response || (typeof response.text !== "function" && typeof response.arrayBuffer !== "function")) {
          throw new Error("海鳴館请求失败：响应无效");
        }
        const status = Number(response.status || 0);
        if (response.ok === false || (status && (status < 200 || status >= 300))) {
          const error = new Error(`海鳴館请求失败：HTTP ${status || "未知"}${response.statusText ? ` ${response.statusText}` : ""}`);
          error.status = status;
          throw error;
        }
        return await readResponseText(response);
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

  function loadCatalog() {
    return remember("catalog", "all", async () => {
      const works = [];
      const byId = new Map();
      const errors = [];
      for (const source of CATALOG_SOURCES) {
        try {
          const pageUrl = new URL(source.path, baseUrl).href;
          const html = await request(pageUrl);
          for (const work of parseCatalogHtml(html, pageUrl, source)) {
            const existing = byId.get(work.externalId);
            if (existing) continue;
            byId.set(work.externalId, work);
            works.push(work);
          }
        } catch (error) {
          errors.push({ source: source.key, message: String(error && error.message ? error.message : error) });
        }
      }
      if (!works.length && errors.length) {
        const error = new Error(`海鳴館目录请求失败：${errors.map((item) => item.message).join("；")}`);
        error.catalogErrors = errors;
        throw error;
      }
      if (errors.length) {
        for (const work of works) work.raw.catalogErrors = errors;
      }
      return works;
    });
  }

  function fetchDetailInternal(parsed) {
    return remember("detail", parsed.id, async () => {
      const html = await request(parsed.url);
      return parseDetailHtml(html, { parsed, baseUrl });
    });
  }

  async function fetchDetail(ref) {
    const parsed = tryParseRef(ref, baseUrl);
    if (!parsed) {
      const value = ref && typeof ref === "object" ? ref.sourceUrl || ref.externalId || ref.url || "" : ref;
      if (typeof ref !== "string" && typeof ref !== "number" && !(ref && typeof ref === "object")) {
        throw new TypeError("海鳴館需要作品番号或详情页 URL 字符串");
      }
      const text = String(value ?? "").trim();
      if (!text) throw new Error("海鳴館需要作品番号或详情页 URL");
      if (/^[a-z][a-z0-9+.-]*:/i.test(text) && !supportsUrl(text)) {
        throw new Error("仅支持 kaimeikan.co.jp / www.kaimeikan.co.jp 的海鳴館页面");
      }
      throw new Error(`无效的海鳴館作品引用：${text}`);
    }
    try {
      const work = await fetchDetailInternal(parsed);
      return cloneWork(work);
    } catch (error) {
      if (error && error.status === 404) {
        const missing = new Error(`海鳴館未找到作品：${parsed.id}`);
        missing.status = 404;
        missing.code = "KAIMEIKAN_NOT_FOUND";
        throw missing;
      }
      throw error;
    }
  }

  async function search(query, searchOptions = {}) {
    const keyword = query === undefined || query === null ? "" : collapseWhitespace(String(query));
    const max = normalizeLimit(searchOptions && searchOptions.limit !== undefined ? searchOptions.limit : 8);
    if (!keyword || max === 0) return [];

    // 1) 番号：直接查详情；404 视为无结果。
    const direct = tryParseRef(keyword, baseUrl);
    if (direct) {
      try {
        return [cloneWork(await fetchDetailInternal(direct))];
      } catch (error) {
        if (error && error.status === 404) return [];
        throw error;
      }
    }

    // 2) 标题/关键词：仅用公开目录本地过滤，再补全前 limit 条详情。
    const catalog = await loadCatalog();
    const top = rankWorks(catalog, keyword, max);
    const works = [];
    for (const summary of top) {
      const parsed = { id: summary.externalId, url: summary.sourceUrl };
      try {
        const detail = await fetchDetailInternal(parsed);
        const merged = cloneWork(detail);
        merged.raw = { ...structuredClone(summary.raw || {}), ...merged.raw };
        works.push(merged);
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
