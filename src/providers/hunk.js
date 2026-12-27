// HUNK CHANNEL（hunk-ch.com）公开页面适配器。仅使用 Node 内置能力。
// 实测路由：搜索 GET /search.php?s=<关键词>&fromSearch=on；详情 GET /movie_detail.php?code=<番号>。
// 站点为 UTF-8 服务端渲染页面，公开搜索/详情无需年龄确认 cookie 或登录。

import { GV_SERIES_PREFIXES } from "../codes.js";

export const info = Object.freeze({
  id: "hunk_channel",
  name: "HUNK CHANNEL",
  homepage: "https://www.hunk-ch.com/",
  description:
    "HUNK CHANNEL / G@MES 官方配信站：按关键词搜索公开作品页，解析番号、标题、剧情、发行日、时长、品牌、标签、封面与样例图；同时代销 Capybara KPP 与 STR8 BOYS SB 系列。",
  mode: "按需查询",
  kind: "official",
  hosts: Object.freeze(["www.hunk-ch.com", "hunk-ch.com"]),
  // 路由按压缩后的字母前缀匹配（如 GV-AI0104 → GVAI、GV-OAV1392 → GVOAV）。
  // 该站同时代销多家厂牌；这里只列实测的 HUNK 自营/G@MES 系前缀，以及对接方要求覆盖的 GMS/HUNK。
  codePrefixes: Object.freeze([
    ...GV_SERIES_PREFIXES,
    "OND",
    "OAV",
    "XIK",
    "FRZ",
    "COB",
    "GV",
    "GAD",
    "GMS",
    "HUNK",
    // MEGA HUNK CHANNEL / BKG 系列。
    "BKG",
    // HUNK CHANNEL 代销 BOYS.BANK / BYB 系列。
    "BYB",
    // HUNK / MEGA HUNK 代销的 KO 系作品，社内番号 KOC 可经标题检索到 KO-GACHI 等页面。
    "KOC",
    "CR",
    "CV",
    "HBM",
    "HW",
    // HUNK CHANNEL 同时代销 Capybara Works（カピバラワークス）的 KPP 系列。
    "KPP",
    // HUNK CHANNEL 同时代销 STR8 BOYS（SB-C / SB-M / SB-K / SB-T 等）。
    "SB",
  ]),
  titleKeywords: Object.freeze([
    "HUNKオリジナル",
    "HUNK WORKER",
    "HUNK CHANNEL",
    "ハンクチャンネル",
    "G@MES",
    "カピバラワークス",
    "Capybara",
    "CAPY",
    "STR8 BOYS",
    "STR8BOYS",
    "ストレートボーイズ",
    "STR8",
  ]),
});

const DEFAULT_BASE_URL = "https://www.hunk-ch.com";
const DEFAULT_DELAY_MS = 900;
const DEFAULT_TIMEOUT_MS = 30000;
const DEFAULT_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const ALLOWED_HOSTS = new Set(info.hosts);
const CODE_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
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
  return String(value ?? "").replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();
}

function htmlToText(fragment) {
  const cleaned = String(fragment ?? "")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|noscript|template)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, " ");
  return collapseWhitespace(decodeEntities(cleaned.replace(/<[^>]*>/g, " ")));
}

function getAttribute(attrs, name) {
  const pattern = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'=<>\`]+))`, "i");
  const match = pattern.exec(String(attrs ?? ""));
  if (!match) return "";
  return decodeEntities(match[1] ?? match[2] ?? match[3] ?? "");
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
  let code = String(productCode ?? "").normalize("NFKC").trim();
  code = code.replace(/^[\[【「『(（]+|[\]】」』)）]+$/g, "");
  code = code.replace(/[\s\u3000]+/g, "");
  while (SALES_SUFFIX_RE.test(code)) code = code.replace(SALES_SUFFIX_RE, "");
  return code.toUpperCase();
}

function normalizeSearchKeyword(keyword) {
  const raw = collapseWhitespace(keyword);
  const compact = raw.replace(/[\s_-]+/g, "").toUpperCase();
  // 旧文件名常省略 G@MES 的 GV- 前缀（如 Ond21004），站点详情码实际为 GV-OND21004。
  if (/^GVOND\d{2,6}$/.test(compact)) return `GV-OND${compact.slice(5)}`;
  const ond = /^OND(\d{2,6})$/.exec(compact);
  if (ond) return `GV-OND${ond[1]}`;
  if (/^GVOAV\d{2,6}$/.test(compact)) return `GV-OAV${compact.slice(5)}`;
  const oav = /^OAV(\d{2,6})$/.exec(compact);
  if (oav) return `GV-OAV${oav[1]}`;
  // 新 G@MES 系列统一由 codes.js 的 GV 系列表归类；这里按 GV 前缀通用归一。
  const gvSeries = /^GV([A-Z]{2,})(\d{2,6})([A-Z]*)$/.exec(compact);
  if (gvSeries) return `GV-${gvSeries[1]}${gvSeries[2]}${gvSeries[3]}`;
  const bareSeries = /^([A-Z]{2,})(\d{2,6})([A-Z]*)$/.exec(compact);
  if (bareSeries && GV_SERIES_PREFIXES.includes(`GV${bareSeries[1]}`)) {
    return `GV-${bareSeries[1]}${bareSeries[2]}${bareSeries[3]}`;
  }
  // HUNK 的 STR8 BOYS 商品页使用 SB-M0578 这类「SB-系列字母+数字」写法；
  // 文件名常见 SBM-0578 / SBM0578，搜索前统一成站点写法。
  const match = /^SB([A-Z])(\d{2,5})([A-Z]*)$/.exec(compact);
  return match ? `SB-${match[1]}${match[2]}${match[3]}` : raw;
}

function normalizeBaseUrl(value) {
  const raw = value === undefined || value === null || String(value).trim() === "" ? DEFAULT_BASE_URL : String(value).trim();
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("HUNK CHANNEL 的 baseUrl 不是有效 URL");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("HUNK CHANNEL 的 baseUrl 仅支持 http/https");
  }
  url.hash = "";
  url.search = "";
  return url.href.replace(/\/+$/, "");
}

function searchUrlFor(keyword, pageUnit, baseUrl) {
  const url = new URL("/search.php", baseUrl);
  url.searchParams.set("s", keyword);
  url.searchParams.set("fromSearch", "on");
  if (pageUnit > 20) url.searchParams.set("page_unit", String(pageUnit));
  return url.href;
}

function detailUrlFor(code, baseUrl) {
  const url = new URL("/movie_detail.php", baseUrl);
  url.searchParams.set("code", code);
  return url.href;
}

function isValidCode(value) {
  return typeof value === "string" && CODE_RE.test(value);
}

function parseDetailRef(ref, baseUrl) {
  let value = ref;
  if (value && typeof value === "object") value = value.sourceUrl || value.externalId || value.url || "";
  if (typeof value !== "string") throw new TypeError("HUNK CHANNEL 需要作品番号或详情页 URL 字符串");
  const trimmed = value.trim();
  if (!trimmed) throw new Error("HUNK CHANNEL 需要作品番号或详情页 URL");

  const looksLikeUrl =
    /^[a-z][a-z0-9+.-]*:/i.test(trimmed) ||
    trimmed.startsWith("/") ||
    trimmed.includes("movie_detail.php") ||
    trimmed.includes("?code=");
  if (!looksLikeUrl) {
    if (!isValidCode(trimmed)) throw new Error(`无效的 HUNK CHANNEL 作品番号：${trimmed}`);
    return trimmed;
  }

  const url = safeUrl(trimmed, baseUrl);
  if (!url) throw new Error(`无效的 HUNK CHANNEL 详情页 URL：${trimmed}`);
  if (!supportsUrl(url.href)) throw new Error("仅支持 hunk-ch.com / www.hunk-ch.com 域名的 HUNK CHANNEL 详情页");
  if (!/\/movie_detail\.php$/i.test(url.pathname)) throw new Error("仅支持 /movie_detail.php 作品详情页 URL");
  const code = String(url.searchParams.get("code") ?? "").trim();
  if (!code) throw new Error("HUNK CHANNEL 详情页 URL 缺少 code 参数");
  if (!isValidCode(code)) throw new Error(`无效的 HUNK CHANNEL 作品番号：${code}`);
  return code;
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
  const match = /(?:発売日|配信日|発売・配信日|リリース日)\s*[:：]\s*(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})/.exec(text);
  return match ? parseDateParts(match[1], match[2], match[3]) : null;
}

function extractSearchRegion(html) {
  const marker = /id\s*=\s*["']newmovie["']/i.exec(html);
  if (!marker) return "";
  const start = marker.index;
  let end = html.indexOf('<div class="page_menu"', start);
  if (end < 0) end = html.indexOf('<td id="contents_right"', start);
  if (end < 0) end = html.length;
  return html.slice(start, end);
}

function extractSearchItems(html, baseUrl) {
  const works = [];
  const seen = new Set();
  const region = extractSearchRegion(html);
  if (!region) return works;
  const itemRe = /<table\b([^>]*\bonClick\s*=\s*"location\.href='([^']*)'"[^>]*)>([\s\S]*?)<\/table>/gi;
  let itemMatch;
  while ((itemMatch = itemRe.exec(region)) !== null) {
    const href = decodeEntities(itemMatch[2]);
    const link = safeUrl(href, baseUrl);
    if (!link || !/\/movie_detail\.php$/i.test(link.pathname)) continue;
    const code = String(link.searchParams.get("code") ?? "").trim();
    if (!isValidCode(code) || seen.has(code)) continue;

    const body = itemMatch[3];
    const imgMatch = /<img\b([^>]*)>/i.exec(body);
    const imgAttrs = imgMatch ? imgMatch[1] : "";
    let title = collapseWhitespace(getAttribute(imgAttrs, "alt"));
    if (!title) {
      const h4 = /<h4\b[^>]*>([\s\S]*?)<\/h4>/i.exec(body);
      if (h4) title = htmlToText(h4[1]);
    }
    if (!title) continue;

    let imageSrc = getAttribute(imgAttrs, "src");
    if (!imageSrc || /^data:/i.test(imageSrc)) {
      imageSrc = getAttribute(imgAttrs, "data-src") || getAttribute(imgAttrs, "data-original");
    }
    const coverUrl = resolveHttpUrl(imageSrc, baseUrl);

    const dateText = /発売日\s*[:：]\s*(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/.exec(htmlToText(body));
    const releaseDate = dateText ? parseDateParts(dateText[1], dateText[2], dateText[3]) : null;
    const summaryMatch = /<p\b[^>]*>([\s\S]*?)<\/p>/i.exec(body);
    const summary = summaryMatch ? htmlToText(summaryMatch[1]) : "";

    seen.add(code);
    works.push({
      source: info.id,
      externalId: code,
      sourceUrl: detailUrlFor(code, baseUrl),
      code: normalizeCode(code),
      title,
      originalTitle: title,
      plot: "",
      releaseDate,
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
      raw: { code, rawTitle: title, summary },
    });
  }
  return works;
}

function extractDetailTitle(html) {
  const region = /<div\b[^>]*class\s*=\s*["'][^"']*\bproduct_detail_centre\b[^"']*["'][^>]*>([\s\S]*?)(?:<div\b[^>]*class\s*=\s*["'][^"']*\bflexslider\b|$)/i.exec(html);
  if (region) {
    const h2 = /<h2\b[^>]*>([\s\S]*?)<\/h2>/i.exec(region[1]);
    if (h2) return htmlToText(h2[1]);
  }
  const docTitle = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  if (!docTitle) return "";
  return htmlToText(docTitle[1]).replace(/^MEGA HUNK CHANNEL.*?\s-\s*/i, "").trim();
}

function extractDataBlock(html) {
  const match = /<div\b[^>]*class\s*=\s*["'][^"']*\bdata\b[^"']*["'][^>]*>([\s\S]*?)<\/div>/i.exec(html);
  return match ? match[1] : "";
}

function extractPlot(html) {
  const marker = html.indexOf("titlebar_story");
  if (marker < 0) return "";
  const after = html.slice(marker);
  const pMatch = /<p\b[^>]*>([\s\S]*?)<\/p>/i.exec(after);
  if (!pMatch) return "";
  let fragment = pMatch[1];
  fragment = fragment.replace(
    /<a\b[^>]*href\s*=\s*["'][^"']*videoplayer\.php[^"']*["'][^>]*>[\s\S]*?<\/a>/gi,
    "",
  );
  fragment = fragment.replace(/\r\n?/g, "\n").replace(/<br\b[^>]*>/gi, "\n");
  fragment = fragment.replace(/<\/(?:p|div|li)\s*>/gi, "\n");
  fragment = fragment.replace(/<!--[\s\S]*?-->/g, "").replace(/<[^>]*>/g, "");
  fragment = decodeEntities(fragment).replace(/\u00a0/g, " ").replace(/[\u200b-\u200d\ufeff]/g, "");
  const lines = fragment.split("\n").map((line) => line.replace(/[ \t\f\v]+/g, " ").trim());
  while (lines.length && !lines[0]) lines.shift();
  while (lines.length && !lines[lines.length - 1]) lines.pop();
  return lines.join("\n").replace(/\n{3,}/g, "\n\n");
}

function extractGallery(html, baseUrl) {
  const marker = /class\s*=\s*["'][^"']*\bflexslider2\b[^"']*["']/i.exec(html);
  if (!marker) return [];
  const start = html.indexOf("<ul", marker.index);
  if (start < 0) return [];
  const end = html.indexOf("</ul>", start);
  if (end < 0) return [];
  const region = html.slice(start, end);
  const urls = [];
  const liRe = /<li\b([^>]*)>\s*<img\b([^>]*)>/gi;
  let match;
  while ((match = liRe.exec(region)) !== null) {
    let src = getAttribute(match[1], "data-thumb");
    if (!src) {
      const img = /<img\b([^>]*)>/i.exec(match[0]);
      src = img ? getAttribute(img[1], "src") || getAttribute(img[1], "data-src") : "";
    }
    const resolved = resolveHttpUrl(src, baseUrl);
    if (resolved && !urls.includes(resolved)) urls.push(resolved);
  }
  return urls;
}

function extractTags(dataHtml, baseUrl) {
  const tags = [];
  const anchorRe = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
  let match;
  while ((match = anchorRe.exec(dataHtml)) !== null) {
    const url = safeUrl(getAttribute(match[1], "href"), baseUrl);
    if (!url || !/\/search\.php$/i.test(url.pathname) || !url.searchParams.has("c")) continue;
    pushUnique(tags, htmlToText(match[2]));
  }
  return tags;
}

function extractActors(dataHtml, baseUrl) {
  const actors = [];
  const seen = new Set();
  const anchorRe = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
  let match;
  while ((match = anchorRe.exec(dataHtml)) !== null) {
    const url = safeUrl(getAttribute(match[1], "href"), baseUrl);
    if (!url) continue;
    const isModelLink =
      /\/model_detail\.php$/i.test(url.pathname) ||
      (url.searchParams.has("model_code") && /\/search\.php$/i.test(url.pathname));
    if (!isModelLink) continue;
    const name = htmlToText(match[2]);
    if (!name || seen.has(name)) continue;
    seen.add(name);
    actors.push({ name });
  }
  return actors;
}

function extractFieldText(dataHtml, label) {
  const pattern = new RegExp(
    `${label}\\s*[:：]\\s*(?:<a\\b[^>]*>([\\s\\S]*?)<\\/a>|([^<]*))`,
    "i",
  );
  const match = pattern.exec(dataHtml);
  if (!match) return "";
  return htmlToText(match[1] ?? match[2] ?? "");
}

function parseDetailHtml(html, { code, baseUrl }) {
  const title = extractDetailTitle(html);
  if (!title || /^ERROR$/i.test(title)) {
    if (/<title\b[^>]*>[\s\S]*?\bERROR\b[\s\S]*?<\/title>/i.test(html) || /^ERROR$/i.test(title)) {
      throw new Error(`HUNK CHANNEL 未找到作品：${code}`);
    }
    throw new Error(`HUNK CHANNEL 详情页无法识别标题：${code}`);
  }

  const dataHtml = extractDataBlock(html);
  const dataText = htmlToText(dataHtml);
  const brand = extractFieldText(dataHtml, "ブランド");
  const releaseMatch = /(?:発売日|配信日|発売・配信日|リリース日)\s*[:：]\s*(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})/.exec(
    dataText.normalize("NFKC"),
  );
  const releaseDate = releaseMatch ? parseDateParts(releaseMatch[1], releaseMatch[2], releaseMatch[3]) : null;
  const runtimeMatch = /収録時間\s*[:：]\s*(\d+)\s*分/.exec(dataText.normalize("NFKC"));
  const runtime = runtimeMatch ? Number(runtimeMatch[1]) || null : null;
  const series = extractFieldText(dataHtml, "シリーズ");
  const director = extractFieldText(dataHtml, "監督");
  const gallery = extractGallery(html, baseUrl);
  const coverUrl = gallery[0] || "";
  const sampleImages = gallery.slice(1);

  return {
    source: info.id,
    externalId: code,
    sourceUrl: detailUrlFor(code, baseUrl),
    code: normalizeCode(code),
    title,
    originalTitle: title,
    plot: extractPlot(html),
    releaseDate,
    runtime,
    studio: brand,
    label: "",
    series,
    director,
    rating: null,
    coverUrl,
    fanartUrl: sampleImages[0] || "",
    sampleImages,
    actors: extractActors(dataHtml, baseUrl),
    tags: extractTags(dataHtml, baseUrl),
    raw: { code, rawTitle: title, brand },
  };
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
    const targetCode = codeCompact || rawCompact;
    if (qCompact.length >= 3 && /^[a-z0-9-]+$/.test(qCompact) && targetCode.startsWith(qCompact)) {
      score += 600 + Math.max(0, 80 - 10 * (targetCode.length - qCompact.length));
    } else if (qBaseCompact.length >= 4 && targetCode.includes(qBaseCompact)) {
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

export function createProvider(options = {}) {
  const opts = options && typeof options === "object" ? options : {};
  const baseUrl = normalizeBaseUrl(opts.baseUrl);
  const delayMs = opts.delayMs === undefined ? DEFAULT_DELAY_MS : Number(opts.delayMs);
  if (!Number.isFinite(delayMs) || delayMs < 0) throw new RangeError("HUNK CHANNEL 的 delayMs 必须是非负数字");
  const timeoutMs = opts.timeoutMs === undefined ? DEFAULT_TIMEOUT_MS : Number(opts.timeoutMs);
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) throw new RangeError("HUNK CHANNEL 的 timeoutMs 必须是正数");
  const fetchImpl = opts.fetchImpl === undefined ? globalThis.fetch : opts.fetchImpl;
  if (typeof fetchImpl !== "function") throw new TypeError("HUNK CHANNEL 需要可用的 fetchImpl");
  const userAgent = opts.userAgent === undefined || opts.userAgent === null ? DEFAULT_USER_AGENT : String(opts.userAgent);
  const cache =
    opts.cache && typeof opts.cache.get === "function" && typeof opts.cache.set === "function" ? opts.cache : new Map();

  let queue = Promise.resolve();
  let lastFinishedAt = null;
  const cacheKey = (kind, id) => `hunk:${baseUrl}:${kind}:${id}`;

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
          throw new Error("HUNK CHANNEL 请求失败：响应无效");
        }
        if (
          response.ok === false ||
          (typeof response.status === "number" && (response.status < 200 || response.status >= 300))
        ) {
          const detail = response.statusText ? ` ${response.statusText}` : "";
          const error = new Error(`HUNK CHANNEL 请求失败：HTTP ${response.status}${detail}`);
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

  async function fetchDetailInternal(code) {
    const key = cacheKey("detail", code);
    const cached = cache.get(key);
    if (cached) return cloneWork(cached);
    const html = await request(detailUrlFor(code, baseUrl));
    const work = parseDetailHtml(html, { code, baseUrl });
    cache.set(key, work);
    return cloneWork(work);
  }

  async function fetchDetail(ref) {
    const code = parseDetailRef(ref, baseUrl);
    return fetchDetailInternal(code);
  }

  async function search(query, searchOptions = {}) {
    const rawKeyword = query === undefined || query === null ? "" : String(query);
    const keyword = normalizeSearchKeyword(rawKeyword);
    const max = normalizeLimit(searchOptions && searchOptions.limit !== undefined ? searchOptions.limit : 8);
    if (!keyword || max === 0) return [];

    const pageUnit = max > 60 ? 100 : max > 20 ? 60 : 20;
    const key = cacheKey("list", `${pageUnit}:${keyword}`);
    let summaries = cache.get(key);
    if (!Array.isArray(summaries)) {
      const html = await request(searchUrlFor(keyword, pageUnit, baseUrl));
      summaries = extractSearchItems(html, baseUrl);
      cache.set(key, summaries);
    }

    const top = rankWorks(summaries, keyword).slice(0, max);
    const works = [];
    for (const summary of top) {
      try {
        // 补全剧情、品牌、标签与样例图；详情缺失时保留搜索页真实线索，不编造字段。
        works.push(await fetchDetailInternal(summary.externalId));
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
