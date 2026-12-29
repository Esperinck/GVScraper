// BRAVO WORKS（bravo-japan.com，Wix 建站）公开页面适配器。仅使用 Node 内置能力。
// 实测路由（2026-12）：
// - 目录页：/best、/bravo、/oooops、/ajito、/lucifer、/gaysian 服务端渲染作品卡片，
//   每页最多约 40 项，链接形如 /dvds/<三位番号>；/dvds 本身只渲染 12 项且分页是前端按钮。
// - 详情页：/dvds/<三位番号>（如 388、069、238），字段 品番/収録時間/発売日/定価/レーベル/備考。
// - 旧作另有静态页 /br-<slug>（如 /br-180），字段写成「品番：BR-180」，两种版式都解析。
// - 站点没有公开的服务端搜索接口（GET /search 返回 404）。search 对番号直接取详情，
//   关键词则从上述公开目录页收集候选后按标题过滤，再按需取详情。
// - 演员、标签、シリーズ、監督在公开详情页未提供，保持空值，不编造。

export const info = Object.freeze({
  id: "bravo_works",
  name: "BRAVO WORKS",
  homepage: "https://www.bravo-japan.com/",
  description:
    "BRAVO WORKS（BRAVO!/ooooPS!!/AJITO/Lucifer/GAYSIAN）官方 Wix 站点：按 BR 番号直取 /dvds/<番号> 详情，或从公开目录页按标题关键词筛选；解析番号、标题、发行日、时长、レーベル、简介、封面与样例图。",
  mode: "按需查询",
  kind: "official",
  hosts: Object.freeze(["www.bravo-japan.com", "bravo-japan.com"]),
  // 页面里的封面与样例图都托管在 Wix 静态 CDN 上，必须一并放行，否则界面上的封面代理
  // （/api/image）会以「不允许代理该域名的图片」拒绝加载，看起来就像没抓到封面。
  imageHosts: Object.freeze(["static.wixstatic.com"]),
  codePrefixes: Object.freeze(["BR"]),
  titleKeywords: Object.freeze(["BRAVO WORKS", "BRAVO-WORKS", "BRAVO!"]),
});

const DEFAULT_BASE_URL = "https://www.bravo-japan.com";
const DEFAULT_DELAY_MS = 900;
const DEFAULT_TIMEOUT_MS = 30000;
const DEFAULT_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const ALLOWED_HOSTS = new Set(info.hosts);
const SALES_SUFFIX_RE = /[_-](?:DVD|BLU-?RAY|BD|DL|DOWNLOAD|WEB|RENTAL)$/i;
const CODE_RE = /^BR-\d{3,4}$/;
const MAX_RESULTS = 100;
const MAX_LIST_PAGES = 12;

// 公开目录页（实测均存在且服务端渲染）。/dvds 只出 12 项，不作为关键词来源。
const LIST_PAGES = Object.freeze(["/best", "/bravo", "/oooops", "/ajito", "/lucifer", "/gaysian"]);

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
  ensp: " ",
  emsp: " ",
  thinsp: " ",
};

const LABEL_STOP = new Set(["品番", "収録時間", "枚数", "発売日", "定価", "レーベル", "備考", "min", "枚組"]);
const NOTE_STOP = new Set(["直販ショップで購入", "取扱店で購入", "bottom of page"]);
const FIELD_LABELS = new Set(["品番", "収録時間", "枚数", "発売日", "定価", "レーベル", "備考"]);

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
    .replace(/<(script|style|noscript|template)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, " ");
  return collapseWhitespace(decodeEntities(cleaned.replace(/<[^>]*>/g, " ")));
}

// 按块级标签切成“行”，供 Wix 里一个字段一个节点（label / value 分行）的版式做顺序解析。
function htmlToLines(html) {
  let text = String(html ?? "")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|noscript|template|svg)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, " ");
  text = text.replace(/\r\n?/g, "\n");
  text = text.replace(/<br\b[^>]*>/gi, "\n");
  text = text.replace(/<\/(?:p|div|h[1-6]|li|tr|td|th|section|header|footer|ul|ol|article)\s*>/gi, "\n");
  text = text.replace(/<[^>]*>/g, " ");
  text = stripInvisible(decodeEntities(text).replace(/\u00a0/g, " "));
  return text
    .split("\n")
    .map((line) => line.replace(/[ \t\f\v]+/g, " ").trim())
    .filter((line) => line.length > 0);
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
  if (!raw) return "";
  const url = safeUrl(raw, baseUrl);
  return url && (url.protocol === "http:" || url.protocol === "https:") ? url.href : "";
}

function metaContent(html, key) {
  const re = /<meta\b([^>]*)>/gi;
  let match;
  const target = String(key ?? "").toLowerCase();
  while ((match = re.exec(String(html ?? ""))) !== null) {
    const attrs = match[1];
    const name = getAttribute(attrs, "name") || getAttribute(attrs, "property");
    if (name.toLowerCase() === target) return getAttribute(attrs, "content");
  }
  return "";
}

// ---------- 番号与 URL ----------

function padProductId(digits) {
  return String(digits).padStart(3, "0");
}

// “br388”“BR-69”“BR_388_DVD”统一为站内写法 “BR-388”“BR-069”；非 BR 番号原样大写返回。
export function normalizeCode(productCode) {
  let code = stripInvisible(String(productCode ?? "").normalize("NFKC")).trim();
  code = code.replace(/^[\[【「『(（]+|[\]】」』)）]+$/g, "");
  while (SALES_SUFFIX_RE.test(code)) code = code.replace(SALES_SUFFIX_RE, "");
  code = code.replace(/[\s\u3000]+/g, "").replace(/[‐‑‒–—―−ー]/g, "-");
  const match = /^BR[-_]?(\d{1,4})$/i.exec(code);
  if (match) return `BR-${padProductId(match[1])}`;
  return code.toUpperCase();
}

function normalizeBaseUrl(value) {
  const raw =
    value === undefined || value === null || String(value).trim() === "" ? DEFAULT_BASE_URL : String(value).trim();
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("BRAVO WORKS 的 baseUrl 不是有效 URL");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("BRAVO WORKS 的 baseUrl 仅支持 http/https");
  }
  url.hash = "";
  url.search = "";
  return url.href.replace(/\/+$/, "");
}

function detailUrlFor(productId, baseUrl) {
  return new URL(`/dvds/${productId}`, baseUrl).href;
}

// 从一个“番号优先”的查询里取产品号：BR-388 / br388 / 388 / “BR-388 标题”。
function productIdFromQuery(query) {
  const raw = String(query ?? "").normalize("NFKC").trim();
  if (!raw) return "";
  const lead = /^(?:BR[\s_\-−ー]*)(\d{1,4})(?=\s|$)/i.exec(raw);
  if (lead) return padProductId(lead[1]);
  const code = normalizeCode(raw);
  const match = /^BR-(\d{1,4})$/.exec(code);
  if (match) return match[1];
  if (/^\d{1,4}$/.test(raw)) return padProductId(raw);
  return "";
}

function parseDetailRef(ref, baseUrl) {
  let value = ref;
  if (value && typeof value === "object") value = value.sourceUrl || value.externalId || value.url || "";
  if (typeof value !== "string") throw new TypeError("BRAVO WORKS 需要作品番号或详情页 URL 字符串");
  const trimmed = value.trim();
  if (!trimmed) throw new Error("BRAVO WORKS 需要作品番号或详情页 URL");

  const looksLikeUrl = /^[a-z][a-z0-9+.-]*:/i.test(trimmed) || trimmed.startsWith("/");
  if (looksLikeUrl) {
    const url = safeUrl(trimmed, baseUrl);
    if (!url) throw new Error(`无效的 BRAVO WORKS 详情页 URL：${trimmed}`);
    if (!supportsUrl(url.href)) {
      throw new Error("仅支持 www.bravo-japan.com / bravo-japan.com 域名的 BRAVO WORKS 详情页");
    }
    const pathname = url.pathname.replace(/\/+$/, "");
    const dvds = /^\/dvds\/(\d{1,4})$/i.exec(pathname);
    if (dvds) {
      const productId = padProductId(dvds[1]);
      return { kind: "dvds", productId, code: `BR-${productId}`, url: detailUrlFor(productId, baseUrl) };
    }
    if (/^\/br-[a-z0-9][a-z0-9-]*$/i.test(pathname)) {
      return { kind: "legacy", code: "", url: url.href };
    }
    throw new Error("仅支持 /dvds/<番号> 或 /br-<作品> 形式的 BRAVO WORKS 详情页 URL");
  }

  const productId = productIdFromQuery(trimmed);
  if (!productId) throw new Error(`无效的 BRAVO WORKS 番号：${trimmed}`);
  const code = `BR-${productId}`;
  return { kind: "dvds", productId, code, url: detailUrlFor(productId, baseUrl) };
}

// ---------- 图片 ----------

function baseMediaUrl(value) {
  const match = /^(https?:\/\/static\.wixstatic\.com\/media\/[^/?#]+?\.(?:jpe?g|png|webp|gif|avif))(?:\/|$)/i.exec(
    String(value ?? "").trim(),
  );
  return match ? match[1] : "";
}

function mediaUrlFromUri(uri) {
  const value = String(uri ?? "").trim();
  if (!value) return "";
  if (/^https?:\/\//i.test(value)) return baseMediaUrl(value);
  return baseMediaUrl(`https://static.wixstatic.com/media/${value.replace(/^\/+/, "")}`);
}

function mediaUrlFromImageInfo(rawAttr) {
  try {
    const info = JSON.parse(decodeEntities(rawAttr));
    return mediaUrlFromUri(info?.imageData?.uri);
  } catch {
    return "";
  }
}

// 主封面在带 wixui-image 的容器里：新页是 wow-image 的 data-image-info，旧页直接是 <img>。
// 新版 Wix Studio 页面（例如 /dvds/099）不再输出 wixui-image 容器，封面图只留在 og:image 与
// 一张 alt 为作品名的 <img> 里，因此再加两步兜底。
export function extractCoverUrl(html, title = "") {
  const marker = /class\s*=\s*["'][^"']*\bwixui-image\b[^"']*["']/i.exec(html);
  if (marker) {
    const chunk = html.slice(marker.index, marker.index + 4000);
    const info = /data-image-info="([^"]*)"/i.exec(chunk);
    if (info) {
      const url = mediaUrlFromImageInfo(info[1]);
      if (url) return url;
    }
    const img = /<img\b[^>]*\bsrc="([^"]+)"/i.exec(chunk);
    const url = img ? baseMediaUrl(img[1]) : "";
    if (url) return url;
  }
  // 兜底 1：og:image（Wix 会同时给媒体原图地址）。
  const ogImage = baseMediaUrl(metaContent(html, "og:image"));
  if (ogImage) return ogImage;
  // 兜底 2：alt 与作品名一致的那张封面图（新布局的封面 <img alt="作品名" src="...">）。
  const wantedAlt = collapseWhitespace(title);
  if (wantedAlt) {
    for (const match of html.matchAll(/<img\b[^>]*>/gi)) {
      const tag = match[0];
      const alt = /\balt="([^"]*)"/i.exec(tag);
      if (!alt || collapseWhitespace(decodeEntities(alt[1])) !== wantedAlt) continue;
      const src = /\bsrc="([^"]+)"/i.exec(tag);
      if (!src) continue;
      const url = baseMediaUrl(src[1]);
      if (url) return url;
    }
  }
  return "";
}

// 样例图：旧式 wixui-gallery__item 里带 data-image-info；新式 pro-gallery 的 data-hook=item-container 里是 <img>。
export function extractGallery(html) {
  const urls = [];
  const add = (url) => {
    if (url && !urls.includes(url)) urls.push(url);
  };
  let index = 0;
  let guard = 0;
  while ((index = html.indexOf("wixui-gallery__item", index)) >= 0 && guard++ < 300) {
    const chunk = html.slice(index, index + 2500);
    const info = /data-image-info="([^"]*)"/i.exec(chunk);
    if (info) add(mediaUrlFromImageInfo(info[1]));
    index += 18;
  }
  index = 0;
  guard = 0;
  while ((index = html.indexOf('data-hook="item-container"', index)) >= 0 && guard++ < 300) {
    const chunk = html.slice(index, index + 2500);
    const img = /<img\b[^>]*\bsrc="([^"]+)"/i.exec(chunk);
    if (img) add(baseMediaUrl(img[1]));
    index += 20;
  }
  // 新版 Wix Studio 图库：图片节点自带 data-hook="gallery-item-image-img"，
  // 该属性在 <img> 标签内部，直接扫整枚标签更稳。
  for (const match of html.matchAll(/<img\b[^>]*>/gi)) {
    const tag = match[0];
    if (!/data-hook=["']gallery-item-image-img["']/i.test(tag)) continue;
    const src = /\bsrc=["']([^"']+)["']/i.exec(tag);
    if (src) add(baseMediaUrl(src[1]));
  }
  return urls;
}

// ---------- 详情解析 ----------

function parseDateParts(year, month, day) {
  const y = Number(year);
  const m = Number(month);
  const d = Number(day);
  if (!Number.isFinite(y) || m < 1 || m > 12 || d < 1 || d > 31) return null;
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return null;
  return `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

function parseDateText(value) {
  const text = String(value ?? "").normalize("NFKC");
  const match = /(\d{4})\s*[年/.\-]\s*(\d{1,2})\s*[月/.\-]\s*(\d{1,2})\s*日?/.exec(text);
  return match ? parseDateParts(match[1], match[2], match[3]) : null;
}

function extractTitle(html, lines) {
  // /dvds/<番号> 版式：返回按钮之后第一行就是作品名（页面 <title> 只有番号）。
  const backIndex = lines.findIndex((line) => line === "戻る");
  if (backIndex >= 0) {
    for (let i = backIndex + 1; i < Math.min(lines.length, backIndex + 4); i++) {
      const line = lines[i];
      if (line && !FIELD_LABELS.has(line)) return line;
    }
  }
  // 旧版 /br-<slug>：og:title = “BRAVO-WORKS | BR-180 标题”。
  const og = collapseWhitespace(metaContent(html, "og:title"));
  const stripped = og.replace(/^BRAVO-WORKS\s*\|\s*/i, "").replace(/^BR-\d{1,4}\s*/i, "").trim();
  if (stripped && !/^\d+$/.test(stripped)) return stripped;
  const heading = /<h2\b[^>]*font-size\s*:\s*30px[^>]*>([\s\S]*?)<\/h2>/i.exec(html);
  if (heading) return htmlToText(heading[1]);
  return "";
}

function extractPlot(html) {
  const desc = metaContent(html, "description") || metaContent(html, "og:description");
  const cleaned = stripInvisible(decodeEntities(desc).replace(/\r\n?/g, "\n").replace(/\u00a0/g, " "));
  const lines = cleaned.split("\n").map((line) => line.replace(/[ \t\f\v]+/g, " ").trim());
  while (lines.length && !lines[0]) lines.shift();
  while (lines.length && !lines[lines.length - 1]) lines.pop();
  return lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

function valueAfterLine(lines, index, pattern, lookahead = 4) {
  const end = Math.min(lines.length - 1, index + lookahead);
  for (let i = index + 1; i <= end; i++) {
    if (pattern.test(lines[i])) return lines[i];
  }
  return "";
}

function looksLikeLabel(line) {
  if (!line || LABEL_STOP.has(line)) return false;
  if (/^\d+$/.test(line) || /\d{4}年|\d+\s*円|\d+\s*分/.test(line)) return false;
  return line.length <= 30;
}

function parseDvdsLayout(lines) {
  const at = (label) => lines.findIndex((line) => line === label);
  const codeIndex = at("品番");
  let code = "";
  if (codeIndex >= 0) {
    const number = valueAfterLine(lines, codeIndex, /^\d{1,4}$/, 2);
    if (number) {
      const prefixRaw = valueAfterLine(lines, codeIndex, /^[A-Za-z]{1,6}\s*[-−ー]\s*$/, 3);
      const prefix = prefixRaw.replace(/[^A-Za-z]/g, "").toUpperCase() || "BR";
      code = normalizeCode(`${prefix}-${number}`);
    }
  }

  const runtimeIndex = at("収録時間");
  const runtimeText = runtimeIndex >= 0 ? valueAfterLine(lines, runtimeIndex, /^\d{1,4}$/, 3) : "";
  const runtime = runtimeText ? Number(runtimeText) || null : null;

  const releaseIndex = at("発売日");
  const releaseText = releaseIndex >= 0 ? valueAfterLine(lines, releaseIndex, /\d{4}\s*[年/.\-]/, 2) : "";
  const releaseDate = releaseText ? parseDateText(releaseText) : null;

  const priceIndex = at("定価");
  const price = priceIndex >= 0 ? valueAfterLine(lines, priceIndex, /円/, 2) : "";

  const labelIndex = at("レーベル");
  const label = labelIndex > 0 && looksLikeLabel(lines[labelIndex - 1]) ? lines[labelIndex - 1] : "";

  const discsIndex = at("枚数");
  let discs = null;
  if (discsIndex > 0) {
    for (let i = discsIndex - 1; i >= Math.max(0, discsIndex - 4); i--) {
      if (/^\d{1,2}$/.test(lines[i])) {
        discs = Number(lines[i]);
        break;
      }
    }
  }

  const noteParts = [];
  const noteIndex = at("備考");
  if (noteIndex >= 0) {
    for (let i = noteIndex + 1; i < lines.length; i++) {
      const line = lines[i];
      if (NOTE_STOP.has(line) || line === "bottom of page") break;
      if (!FIELD_LABELS.has(line)) noteParts.push(line);
    }
  }

  return { code, runtime, releaseDate, label, price, discs, note: noteParts.join("\n").trim() };
}

function parseLegacyLayout(lines) {
  const joined = lines.join("\n");
  const codeMatch = /品番\s*[:：]\s*([A-Za-z]{1,6}[\s_\-−ー]*\d{1,4})/.exec(joined);
  const code = codeMatch ? normalizeCode(codeMatch[1]) : "";
  const releaseMatch = /発売日\s*[:：]\s*(\d{4})\s*[年/.\-]\s*(\d{1,2})\s*[月/.\-]\s*(\d{1,2})/.exec(joined);
  const runtimeMatch = /収録(?:時間|分数)\s*[:：]\s*(\d{1,4})\s*分/.exec(joined);
  const labelMatch = /レーベル\s*[:：]\s*([^\n]+)/.exec(joined);
  const priceMatch = /価格\s*[:：]\s*([^\n]+)/.exec(joined);
  const discsMatch = /枚数\s*[:：]\s*(\d{1,2})/.exec(joined);
  const label = labelMatch ? collapseWhitespace(labelMatch[1]) : "";
  return {
    code,
    runtime: runtimeMatch ? Number(runtimeMatch[1]) || null : null,
    releaseDate: releaseMatch ? parseDateParts(releaseMatch[1], releaseMatch[2], releaseMatch[3]) : null,
    label,
    price: priceMatch ? collapseWhitespace(priceMatch[1]) : "",
    discs: discsMatch ? Number(discsMatch[1]) : null,
    note: "",
  };
}

function isNotFoundPage(html) {
  return /There(?:'|’|&#39;|&rsquo;|&apos;)s\s+Nothing\s+Here|ページが見つかりません|お探しのページは見つかりませんでした/i.test(
    String(html ?? ""),
  );
}

function parseDetailHtml(html, { baseUrl, sourceUrl, expectedCode = "" }) {
  const text = String(html ?? "");
  const lines = htmlToLines(text);
  const hasDvdsLayout = lines.some((line) => line === "品番");
  if (!hasDvdsLayout && isNotFoundPage(text)) {
    throw new Error(`BRAVO WORKS 未找到作品：${expectedCode || sourceUrl}`);
  }

  const title = extractTitle(text, lines);
  if (!title) {
    if (isNotFoundPage(text)) throw new Error(`BRAVO WORKS 未找到作品：${expectedCode || sourceUrl}`);
    throw new Error(`BRAVO WORKS 详情页无法识别标题：${expectedCode || sourceUrl}`);
  }

  const layout = hasDvdsLayout ? "dvds" : "legacy";
  const fields = layout === "dvds" ? parseDvdsLayout(lines) : parseLegacyLayout(lines);
  const code = fields.code || expectedCode;

  const coverUrl = extractCoverUrl(text, title);
  const gallery = extractGallery(text).filter((url) => url !== coverUrl);
  const sampleImages = gallery;

  return {
    source: info.id,
    externalId: code || `BR-${padProductId(/(\d{1,4})/.exec(sourceUrl.replace(/.*\//, ""))?.[1] || "0")}`,
    sourceUrl,
    code,
    title,
    originalTitle: title,
    plot: extractPlot(text),
    releaseDate: fields.releaseDate,
    runtime: fields.runtime,
    // 站点只有“レーベル”（BRAVO!/ooooPS!!/AJITO/Lucifer/GAYSIAN），公司名统一记 BRAVO WORKS。
    studio: "BRAVO WORKS",
    label: fields.label,
    series: "",
    director: "",
    rating: null,
    coverUrl,
    fanartUrl: sampleImages[0] || "",
    sampleImages,
    actors: [],
    tags: [],
    raw: {
      code,
      layout,
      productId: /^BR-(\d{1,4})$/.exec(code)?.[1] || "",
      label: fields.label,
      price: fields.price,
      discs: fields.discs,
      note: fields.note,
      canonical: sourceUrl,
    },
  };
}

// ---------- 目录页候选 ----------

function extractListCandidates(html, baseUrl) {
  const works = [];
  const seen = new Set();
  const anchorRe = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
  let match;
  while ((match = anchorRe.exec(String(html ?? ""))) !== null) {
    const url = safeUrl(getAttribute(match[1], "href"), baseUrl);
    if (!url) continue;
    const idMatch = /^\/dvds\/(\d{1,4})$/i.exec(url.pathname.replace(/\/+$/, ""));
    if (!idMatch) continue;
    const productId = padProductId(idMatch[1]);
    const inner = match[2];
    const titleMatch = /data-testid="gallery-item-title"[^>]*>([\s\S]*?)<\/div>/i.exec(inner);
    const imgMatch = /<img\b([^>]*)>/i.exec(inner);
    let title = titleMatch ? htmlToText(titleMatch[1]) : "";
    if (!title && imgMatch) title = collapseWhitespace(getAttribute(imgMatch[1], "alt"));
    if (!title) continue;

    const codeMatch = /data-testid="gallery-item-description"[^>]*>([\s\S]*?)<\/p>/i.exec(inner);
    let code = codeMatch ? normalizeCode(htmlToText(codeMatch[1])) : "";
    if (!CODE_RE.test(code)) code = normalizeCode(`BR-${productId}`);
    if (seen.has(code)) continue;
    seen.add(code);

    const src = imgMatch ? getAttribute(imgMatch[1], "src") : "";
    works.push({
      source: info.id,
      externalId: code,
      sourceUrl: detailUrlFor(productId, baseUrl),
      code,
      title,
      originalTitle: title,
      plot: "",
      releaseDate: null,
      runtime: null,
      studio: "BRAVO WORKS",
      label: "",
      series: "",
      director: "",
      rating: null,
      coverUrl: baseMediaUrl(src),
      fanartUrl: "",
      sampleImages: [],
      actors: [],
      tags: [],
      raw: { code, productId, listTitle: title },
    });
  }
  return works;
}

// ---------- 排序与工具 ----------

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
  const codeCompact = compact(work.code || work.externalId);
  const title = fold(work.title);
  const titleCompact = compact(work.title);
  let score = 0;

  if (q === compact(work.code || work.externalId) || qCompact === codeCompact) score += 1200;
  else if (codeCompact.startsWith(qCompact)) score += 600;

  if (title) {
    if (title === q || titleCompact === qCompact) score += 1000;
    else if (title.startsWith(q) || titleCompact.startsWith(qCompact)) score += 750;
    else if (title.includes(q) || titleCompact.includes(qCompact)) score += 550;
  }
  return score;
}

function rankWorks(works, query) {
  return works
    .map((work, index) => ({ work, index, score: relevanceScore(work, query) }))
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map((entry) => entry.work);
}

function matchesKeyword(title, query) {
  const titleCompact = compact(title);
  const tokens = String(query)
    .split(/\s+/)
    .map(compact)
    .filter(Boolean);
  if (!tokens.length) return false;
  return tokens.every((token) => titleCompact.includes(token));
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
  const parsed = safeUrl(String(url).trim(), undefined);
  if (!parsed || (parsed.protocol !== "http:" && parsed.protocol !== "https:")) return false;
  if (parsed.username || parsed.password) return false;
  return ALLOWED_HOSTS.has(parsed.hostname.toLowerCase());
}

export function createProvider(options = {}) {
  const opts = options && typeof options === "object" ? options : {};
  const baseUrl = normalizeBaseUrl(opts.baseUrl);
  const delayMs = opts.delayMs === undefined ? DEFAULT_DELAY_MS : Number(opts.delayMs);
  if (!Number.isFinite(delayMs) || delayMs < 0) throw new RangeError("BRAVO WORKS 的 delayMs 必须是非负数字");
  const timeoutMs = opts.timeoutMs === undefined ? DEFAULT_TIMEOUT_MS : Number(opts.timeoutMs);
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) throw new RangeError("BRAVO WORKS 的 timeoutMs 必须是正数");
  const fetchImpl = opts.fetchImpl === undefined ? globalThis.fetch : opts.fetchImpl;
  if (typeof fetchImpl !== "function") throw new TypeError("BRAVO WORKS 需要可用的 fetchImpl");
  const userAgent = opts.userAgent === undefined || opts.userAgent === null ? DEFAULT_USER_AGENT : String(opts.userAgent);
  const cache =
    opts.cache && typeof opts.cache.get === "function" && typeof opts.cache.set === "function" ? opts.cache : new Map();

  let queue = Promise.resolve();
  let lastFinishedAt = null;
  const cacheKey = (kind, id) => `bravo:${baseUrl}:${kind}:${id}`;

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
          throw new Error("BRAVO WORKS 请求失败：响应无效");
        }
        if (
          response.ok === false ||
          (typeof response.status === "number" && (response.status < 200 || response.status >= 300))
        ) {
          const detail = response.statusText ? ` ${response.statusText}` : "";
          const error = new Error(`BRAVO WORKS 请求失败：HTTP ${response.status}${detail}`);
          error.status = response.status;
          throw error;
        }
        // 站点为 UTF-8（meta charset 与响应头一致）。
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

  async function fetchDetailByRef(target) {
    const key = cacheKey("detail", target.kind === "dvds" ? target.code : target.url);
    const cached = cache.get(key);
    if (cached) return cloneWork(cached);
    let html;
    try {
      html = await request(target.url);
    } catch (error) {
      if (error && error.status === 404) {
        throw new Error(`BRAVO WORKS 未找到作品：${target.code || target.url}`);
      }
      throw error;
    }
    const work = parseDetailHtml(html, { baseUrl, sourceUrl: target.url, expectedCode: target.code });
    cache.set(key, work);
    return cloneWork(work);
  }

  async function fetchDetail(ref) {
    return fetchDetailByRef(parseDetailRef(ref, baseUrl));
  }

  async function loadListCandidates() {
    const key = cacheKey("lists", "all");
    const cached = cache.get(key);
    if (Array.isArray(cached)) return cached;
    const out = [];
    const seen = new Set();
    let lastError = null;
    let succeeded = 0;
    for (const path of LIST_PAGES.slice(0, MAX_LIST_PAGES)) {
      try {
        const html = await request(new URL(path, baseUrl).href);
        const items = extractListCandidates(html, baseUrl);
        succeeded++;
        for (const item of items) {
          if (seen.has(item.externalId)) continue;
          seen.add(item.externalId);
          out.push(item);
        }
      } catch (error) {
        lastError = error;
      }
    }
    if (succeeded === 0 && lastError) throw lastError;
    cache.set(key, out);
    return out;
  }

  async function search(query, searchOptions = {}) {
    const keyword = collapseWhitespace(query === undefined || query === null ? "" : String(query));
    const max = normalizeLimit(searchOptions && searchOptions.limit !== undefined ? searchOptions.limit : 8);
    if (!keyword || max === 0) return [];

    // 番号查询：直接取详情（覆盖 1~388 全部 /dvds/<番号>）。
    const productId = productIdFromQuery(keyword);
    if (productId) {
      try {
        return [await fetchDetailByRef(parseDetailRef(productId, baseUrl))];
      } catch (error) {
        if (error && error.status === 404) return [];
        if (/未找到作品|无法识别标题/.test(String(error && error.message ? error.message : error))) return [];
        throw error;
      }
    }

    // 关键词：站点无公开搜索接口，改为在公开目录页候选里按标题过滤。
    const candidates = await loadListCandidates();
    const matched = candidates.filter((work) => matchesKeyword(work.title, keyword));
    const top = rankWorks(matched, keyword).slice(0, max);
    const works = [];
    for (const summary of top) {
      try {
        works.push(await fetchDetailByRef(parseDetailRef(summary.externalId, baseUrl)));
      } catch (error) {
        // 详情失败时保留目录页真实线索，不编造字段。
        const fallback = cloneWork(summary);
        fallback.raw.detailError = String(error && error.message ? error.message : error);
        works.push(fallback);
      }
    }
    return works;
  }

  return { info, supportsUrl, search, fetchDetail };
}
