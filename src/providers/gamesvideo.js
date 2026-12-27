// GAMES VIDEO / G@MES 官方通贩（games-video.co.jp）公开页面适配器。仅使用 Node 内置能力。
// 路由：搜索 GET /search.php?s=<关键词>&fromSearch=on，详情 GET /dvd_detail.php?code=<番号>。
// 页面为旧式 PHP/HTML，可能带 UTF-8 BOM，也可能使用 Shift_JIS；按 BOM/响应头/meta 解码。

export const info = Object.freeze({
  id: "games_video",
  name: "GAMES VIDEO",
  homepage: "https://www.games-video.co.jp/",
  description:
    "GAMES VIDEO / G@MES 官方通贩 DVD 目录：按番号、标题或演员名查询，解析发行日、厂牌、标签、简介、封面与剧照。",
  mode: "按需查询",
  kind: "official",
  hosts: Object.freeze(["www.games-video.co.jp", "games-video.co.jp"]),
  // 已在站内目录核实的前缀：HNK=HUNK VIDEO、WIG=WILD GAMES、CLC=GAMES COLLECTION、
  // VGG=virtual G、URG=裏GAMES、STG/GMS=STYLE、MST=MONSTER、PLD=価格改訂版。
  codePrefixes: Object.freeze(["HNK", "WIG", "CLC", "VGG", "URG", "STG", "GMS", "MST", "PLD"]),
  titleKeywords: Object.freeze([]),
});

const DEFAULT_BASE_URL = "https://www.games-video.co.jp";
const DEFAULT_DELAY_MS = 900;
const DEFAULT_TIMEOUT_MS = 30000;
const DEFAULT_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const ALLOWED_HOSTS = new Set(info.hosts);
const CODE_RE = /^[A-Z0-9][A-Z0-9._-]*$/;
const SALES_SUFFIX_RE = /[_-](?:DVD|BLU-?RAY|BD|DL|DOWNLOAD|WEB|RENTAL)$/i;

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

function stripLeadingColon(text) {
  return String(text ?? "").replace(/^[\s:：]+/, "").trim();
}

export function normalizeCode(value) {
  let code = String(value ?? "").normalize("NFKC").trim();
  while (SALES_SUFFIX_RE.test(code)) code = code.replace(SALES_SUFFIX_RE, "");
  return code.toUpperCase();
}

// “HNK190”“hnk-190”“HNK_190”都归到站内写法 “HNK-190”；不是番号时返回空串。
function canonicalCodeQuery(value) {
  const raw = String(value ?? "").trim().normalize("NFKC");
  const match = /^([A-Za-z]{2,5})[\s_-]*(\d{1,5})([A-Za-z])?$/.exec(raw);
  if (!match) return "";
  return `${match[1].toUpperCase()}-${match[2]}${(match[3] || "").toUpperCase()}`;
}

function queryVariants(query) {
  const raw = String(query ?? "").trim();
  const out = [];
  const add = (value) => {
    if (value && !out.includes(value)) out.push(value);
  };
  add(canonicalCodeQuery(raw));
  add(raw);
  return out;
}

function isValidCode(value) {
  return typeof value === "string" && value.length > 0 && value.length <= 64 && CODE_RE.test(value);
}

function normalizeBaseUrl(value) {
  const raw =
    value === undefined || value === null || String(value).trim() === "" ? DEFAULT_BASE_URL : String(value).trim();
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("GAMES VIDEO 的 baseUrl 不是有效 URL");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("GAMES VIDEO 的 baseUrl 仅支持 http/https");
  }
  url.hash = "";
  url.search = "";
  return url.href.replace(/\/+$/, "");
}

function detailUrlFor(code, baseUrl) {
  const url = new URL("/dvd_detail.php", baseUrl);
  url.searchParams.set("code", code);
  return url.href;
}

function searchUrlFor(keyword, baseUrl) {
  const url = new URL("/search.php", baseUrl);
  url.searchParams.set("s", keyword);
  url.searchParams.set("fromSearch", "on");
  return url.href;
}

function parseDetailRef(ref, baseUrl) {
  if (typeof ref !== "string") throw new TypeError("GAMES VIDEO 需要番号或详情页 URL 字符串");
  const value = ref.trim();
  if (!value) throw new Error("GAMES VIDEO 需要番号或详情页 URL");

  const looksLikeUrl =
    /^[a-z][a-z0-9+.-]*:/i.test(value) || value.startsWith("/") || value.includes("dvd_detail.php") || value.includes("?");
  let code = value;
  if (looksLikeUrl) {
    const url = safeUrl(value, baseUrl);
    if (!url) throw new Error(`无效的 GAMES VIDEO 番号引用：${value}`);
    if (!supportsUrl(url.href)) {
      throw new Error("仅支持 www.games-video.co.jp / games-video.co.jp 域名的 GAMES VIDEO 详情页");
    }
    if (url.pathname.toLowerCase() !== "/dvd_detail.php") {
      throw new Error("仅支持 /dvd_detail.php 作品详情页 URL");
    }
    code = String(url.searchParams.get("code") ?? "").trim();
    if (!code) throw new Error("GAMES VIDEO 详情页 URL 缺少 code 参数");
  }
  const normalized = normalizeCode(code);
  if (!isValidCode(normalized)) throw new Error(`无效的 GAMES VIDEO 番号：${code}`);
  return normalized;
}

// ---------- 编码 ----------

function normalizeCharsetLabel(label) {
  const value = String(label ?? "")
    .trim()
    .toLowerCase()
    .replace(/^["']+|["']+$/g, "");
  if (!value) return "";
  if (/^(shift[_-]?jis|sjis|x-sjis|ms_kanji|csshiftjis|windows-31j|cp932)$/.test(value)) return "shift_jis";
  if (/^(euc[_-]?jp|csEUCPkdFmtJapanese)$/i.test(value)) return "euc-jp";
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

function decodeBytes(bytes, charset) {
  try {
    return new TextDecoder(charset).decode(bytes);
  } catch {
    return new TextDecoder("utf-8").decode(bytes);
  }
}

function decodeHtml(bytes, contentType) {
  const text = decodeBytes(bytes, detectCharset(bytes, contentType));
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
  throw new Error("GAMES VIDEO 请求失败：响应无效");
}

// ---------- 搜索列表解析 ----------

function extractListItems(html, baseUrl) {
  const works = [];
  const seen = new Set();
  const liPattern = /<li\b[^>]*>([\s\S]*?)<\/li>/gi;
  let match;
  while ((match = liPattern.exec(html)) !== null) {
    const inner = match[1];
    const detailAnchors = [];
    for (const anchor of extractAnchors(inner)) {
      const url = safeUrl(anchor.href, baseUrl);
      if (url && url.pathname.toLowerCase() === "/dvd_detail.php" && url.searchParams.get("code")) {
        detailAnchors.push({ anchor, url });
      }
    }
    if (!detailAnchors.length) continue;
    const code = normalizeCode(detailAnchors[0].url.searchParams.get("code"));
    if (!isValidCode(code) || seen.has(code)) continue;

    let rawTitle = "";
    for (const item of detailAnchors) {
      if (item.anchor.text && item.anchor.text !== "作品詳細を見る") {
        rawTitle = item.anchor.text;
        break;
      }
    }
    if (!rawTitle) {
      for (const item of detailAnchors) {
        const img = /<img\b([^>]*)>/i.exec(item.anchor.html);
        if (img) {
          rawTitle = getAttribute(img[1], "alt");
          if (rawTitle) break;
        }
      }
    }
    const title = collapseWhitespace(rawTitle);
    if (!title) continue;

    const imgMatch = /<img\b([^>]*)>/i.exec(inner);
    let imageSrc = imgMatch ? getAttribute(imgMatch[1], "src") : "";
    if ((!imageSrc || /^data:/i.test(imageSrc)) && imgMatch) {
      imageSrc = getAttribute(imgMatch[1], "data-src") || getAttribute(imgMatch[1], "data-original");
    }
    const coverUrl = resolveHttpUrl(imageSrc, baseUrl);

    seen.add(code);
    works.push({
      source: info.id,
      externalId: code,
      sourceUrl: detailUrlFor(code, baseUrl),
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
      coverUrl,
      fanartUrl: "",
      sampleImages: [],
      actors: [],
      tags: [],
      raw: { code, listTitle: title },
    });
  }
  return works;
}

// ---------- 详情解析 ----------

function extractDetailTitle(html) {
  const match =
    /<div\b[^>]*class\s*=\s*["'][^"']*\btitlebar\b[^"']*["'][^>]*>[\s\S]*?<h2\b[^>]*>([\s\S]*?)<\/h2>/i.exec(html);
  return match ? htmlToText(match[1]) : "";
}

function extractPropertyTable(html) {
  const table = /<table\b[^>]*\bid\s*=\s*["']property["'][^>]*>([\s\S]*?)<\/table>/i.exec(html);
  const rows = [];
  if (!table) return { text: "", rows };
  const rowPattern = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi;
  let match;
  while ((match = rowPattern.exec(table[1])) !== null) {
    const text = htmlToText(match[1]);
    const labelMatch = /^\s*([^：:]{1,24})[：:]\s*([\s\S]*)$/.exec(text);
    if (labelMatch) rows.push({ label: labelMatch[1].trim(), value: labelMatch[2].trim(), html: match[1] });
  }
  return { text: htmlToText(table[1]), rows };
}

function findRow(rows, label) {
  return rows.find((row) => row.label.replace(/\s+/g, "").includes(label)) || null;
}

function extractCategoryTags(rowHtml, baseUrl) {
  const tags = [];
  if (!rowHtml) return tags;
  for (const anchor of extractAnchors(rowHtml)) {
    if (!anchor.text) continue;
    const url = safeUrl(anchor.href, baseUrl);
    if (url && url.pathname.toLowerCase() === "/search.php") pushUnique(tags, anchor.text);
  }
  if (!tags.length) {
    const text = stripLeadingColon(htmlToText(rowHtml));
    for (const part of text.split(/\s*[\/／]\s*/)) pushUnique(tags, part);
  }
  return tags;
}

function extractActors(html, baseUrl) {
  const heading = /<h3\b[^>]*>\s*■\s*出演モデル\s*<\/h3>/i.exec(html);
  if (!heading) return [];
  let rest = html.slice(heading.index + heading[0].length);
  const nextHeading = rest.search(/<h3\b/i);
  if (nextHeading >= 0) rest = rest.slice(0, nextHeading);
  const names = [];
  for (const anchor of extractAnchors(rest)) {
    const url = safeUrl(anchor.href, baseUrl);
    if (!url || url.pathname.toLowerCase() !== "/search.php" || !url.searchParams.has("model")) continue;
    pushUnique(names, anchor.text);
  }
  return names;
}

function extractGallery(html, baseUrl) {
  const urls = [];
  const collect = (fragment) => {
    for (const anchor of extractAnchors(fragment)) {
      const url = safeUrl(anchor.href, baseUrl);
      if (!url || !/\/product\/thumb_b\//i.test(url.pathname)) continue;
      if (!urls.includes(url.href)) urls.push(url.href);
    }
  };
  const heading = /<h3\b[^>]*>\s*■\s*ギャラリー\s*<\/h3>/i.exec(html);
  if (heading) {
    let rest = html.slice(heading.index + heading[0].length);
    const nextHeading = rest.search(/<h3\b/i);
    if (nextHeading >= 0) rest = rest.slice(0, nextHeading);
    collect(rest);
  }
  if (!urls.length) collect(html);
  return urls;
}

function extractCover(html, baseUrl) {
  const large =
    /<a\b[^>]*\bhref\s*=\s*["']([^"']*\/product\/l\/[^"']+)["'][^>]*\brel\s*=\s*["'][^"']*lightbox/i.exec(html) ||
    /<a\b[^>]*\brel\s*=\s*["'][^"']*lightbox[^"']*["'][^>]*\bhref\s*=\s*["']([^"']*\/product\/l\/[^"']+)["']/i.exec(html);
  if (large) return resolveHttpUrl(large[1], baseUrl);
  const small = /<img\b[^>]*\bsrc\s*=\s*["']([^"']*\/product\/sm\/[^"']+)["']/i.exec(html);
  return small ? resolveHttpUrl(small[1], baseUrl) : "";
}

function htmlFragmentToText(fragment) {
  let text = String(fragment ?? "").replace(/\r\n?/g, "\n");
  // 原始换行只是 HTML 排版空白；语义换行只来自 <br>。
  text = text.replace(/<!--[\s\S]*?-->/g, " ").replace(/\n/g, " ");
  text = text.replace(/<br\b[^>]*>/gi, "\n");
  text = text.replace(/<[^>]*>/g, "");
  text = decodeEntities(text).replace(/\u00a0/g, " ");
  const lines = text.split("\n").map((line) => line.replace(/[ \t\f\v]+/g, " ").trim());
  while (lines.length && !lines[0]) lines.shift();
  while (lines.length && !lines[lines.length - 1]) lines.pop();
  return lines.join("\n").replace(/\n{3,}/g, "\n\n");
}

function extractPlot(html) {
  const heading = /<h3\b[^>]*>\s*■\s*作品詳細\s*<\/h3>/i.exec(html);
  if (!heading) return "";
  let rest = html.slice(heading.index + heading[0].length);
  const nextHeading = rest.search(/<h3\b/i);
  if (nextHeading >= 0) rest = rest.slice(0, nextHeading);
  const paragraph = /<p\b[^>]*>([\s\S]*?)<\/p>/i.exec(rest);
  return paragraph ? htmlFragmentToText(paragraph[1]) : "";
}

function parseDateText(fragment) {
  const text = htmlToText(fragment).normalize("NFKC").replace(/\s+/g, "");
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

function parseRuntime(text) {
  if (!text) return null;
  const normalized = String(text).normalize("NFKC");
  const minutes = /(\d+)\s*分/.exec(normalized);
  if (!minutes) return null;
  const value = Number(minutes[1]);
  return value > 0 ? value : null;
}

function parseDetailHtml(html, code, baseUrl) {
  const title = extractDetailTitle(html);
  if (!title) {
    if (/該当する商品|見つかりません|エラー/i.test(html)) throw new Error(`GAMES VIDEO 未找到作品：${code}`);
    throw new Error(`GAMES VIDEO 详情页无法识别标题：${code}`);
  }

  const property = extractPropertyTable(html);
  const labelRow = findRow(property.rows, "レーベル");
  const mediaRow = findRow(property.rows, "メディア");
  const runtimeRow = findRow(property.rows, "収録時間");
  const categoryRow = findRow(property.rows, "カテゴリー");
  const label = labelRow ? labelRow.value : "";
  const media = mediaRow ? mediaRow.value : "";
  const tags = extractCategoryTags(categoryRow ? categoryRow.html : "", baseUrl);
  const seriesTag = tags.find((tag) => tag.replace(/\s+/g, "").endsWith("シリーズ")) || "";
  const series = seriesTag ? seriesTag.replace(/\s*シリーズ$/, "").trim() : "";
  const gallery = extractGallery(html, baseUrl);
  const actors = extractActors(html, baseUrl);

  return {
    source: info.id,
    externalId: code,
    sourceUrl: detailUrlFor(code, baseUrl),
    code,
    title,
    originalTitle: title,
    plot: extractPlot(html),
    releaseDate: parseDateText(property.text),
    runtime: parseRuntime(runtimeRow ? runtimeRow.value : property.text),
    // 站点只提供“レーベル”一个厂牌字段，这里同时填入 studio 与 label。
    studio: label,
    label,
    series,
    director: "",
    rating: null,
    coverUrl: extractCover(html, baseUrl),
    fanartUrl: gallery[0] || "",
    sampleImages: gallery,
    actors: actors.map((name) => ({ name })),
    tags,
    raw: { code, label, media },
  };
}

// ---------- 排序与工具 ----------

function fold(value) {
  return String(value ?? "").normalize("NFKC").trim().toLowerCase();
}

function compact(value) {
  return fold(value).replace(/[^\p{L}\p{N}]+/gu, "");
}

// 只用于排序：番号精确 > 番号前缀/包含 > 标题精确/前缀/包含 > 多词命中。
// 演员名查询的结果标题通常不含关键词，零分条目必须保留原列表顺序。
function relevanceScore(work, query) {
  const q = fold(query);
  const qCompact = compact(query);
  if (!qCompact) return 0;
  const code = fold(work.code || work.externalId);
  const codeCompact = compact(code);
  const title = fold(work.title);
  const titleCompact = compact(work.title);
  let score = 0;

  if (q === code || (qCompact && codeCompact === qCompact)) score += 1200;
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
      if (codeCompact === tokenCompact) score += 160;
      else if (title.includes(token) || titleCompact.includes(tokenCompact)) score += 120;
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

function cloneWork(work) {
  return {
    ...work,
    sampleImages: [...work.sampleImages],
    actors: work.actors.map((actor) => ({ ...actor })),
    tags: [...work.tags],
    raw: work.raw && typeof work.raw === "object" ? { ...work.raw } : work.raw,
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
  if (!Number.isFinite(delayMs) || delayMs < 0) throw new RangeError("GAMES VIDEO 的 delayMs 必须是非负数字");
  const timeoutMs = opts.timeoutMs === undefined ? DEFAULT_TIMEOUT_MS : Number(opts.timeoutMs);
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) throw new RangeError("GAMES VIDEO 的 timeoutMs 必须是正数");
  const fetchImpl = opts.fetchImpl === undefined ? globalThis.fetch : opts.fetchImpl;
  if (typeof fetchImpl !== "function") throw new TypeError("GAMES VIDEO 需要可用的 fetchImpl");
  const userAgent = opts.userAgent === undefined || opts.userAgent === null ? DEFAULT_USER_AGENT : String(opts.userAgent);
  const cache =
    opts.cache && typeof opts.cache.get === "function" && typeof opts.cache.set === "function" ? opts.cache : new Map();

  let queue = Promise.resolve();
  let lastFinishedAt = null;
  const cacheKey = (kind, id) => `games_video:${baseUrl}:${kind}:${id}`;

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
        if (!response) throw new Error("GAMES VIDEO 请求失败：响应无效");
        if (
          response.ok === false ||
          (typeof response.status === "number" && (response.status < 200 || response.status >= 300))
        ) {
          const detail = response.statusText ? ` ${response.statusText}` : "";
          const error = new Error(`GAMES VIDEO 请求失败：HTTP ${response.status}${detail}`);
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

  async function fetchDetail(ref) {
    const code = parseDetailRef(ref, baseUrl);
    const key = cacheKey("detail", code);
    const cached = cache.get(key);
    if (cached) return cloneWork(cached);
    const html = await request(detailUrlFor(code, baseUrl));
    const work = parseDetailHtml(html, code, baseUrl);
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
      summaries = [];
      for (const variant of queryVariants(keyword)) {
        const html = await request(searchUrlFor(variant, baseUrl));
        summaries = extractListItems(html, baseUrl);
        if (summaries.length) break;
      }
      cache.set(key, summaries);
    }

    const top = rankWorks(summaries, keyword).slice(0, max);
    const works = [];
    for (const summary of top) {
      try {
        // 补全发行日、厂牌、简介、演员与剧照；详情失败时保留列表页线索。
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
