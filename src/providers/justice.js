// JUSTICE 官网（justice01.com）适配器。仅使用 Node 内置能力。
//
// 站点实况（2026-12 探测，HTTPS 公开、UTF-8）：
// - 官网是 WordPress（Cocoon 主题）+ EC-CUBE 商城（/shop/）的组合。
// - 作品评测/介绍页为 WordPress 文章：/justice185th/、/guilty064th/ 等，
//   搜索入口为 /?s=<关键词>，结果卡片为「a.entry-card-wrap > article」。
// - 作品页公开提供：标题、番号（标题写法如 JUSTICE18(5th) / JUSTICE5th02）、
//   评测正文、Act 标题里的演员名、ジャケットA/B 封面、Still 样例图、价格。
// - 发行日与时长只写在正文（如「2026年！12月作品」「12月18日発売」「2時間33分」），
//   商城详情 /shop/products/detail/<id> 也是公开的，提供商品名/商品コード/说明/封面；
//   两者都不需要登录，年龄确认只是前端 JS，不影响服务端 HTML。
// - 没有发现登录墙或 CAPTCHA 墙；若未来出现则本适配器会保留空字段并在 raw 标注 detailError。

export const info = Object.freeze({
  id: "justice",
  name: "JUSTICE",
  homepage: "https://www.justice01.com/",
  description:
    "JUSTICE / GUILTY 官方站：按番号、标题或演员检索公开作品页，解析番号、标题、发行日、时长、系列、标签、简介、演员、封面与样例图。无需登录。",
  mode: "按需查询",
  kind: "official",
  hosts: Object.freeze(["www.justice01.com", "justice01.com"]),
  // 作品番号由系列前缀 + 季数序数 + 作品序号组成（如 JUSTICE5TH18、GUILTY4TH06）。
  codePrefixes: Object.freeze(["JUSTICE", "GUILTY"]),
  titleKeywords: Object.freeze(["JUSTICE", "GUILTY", "ジャスティス"]),
});

const DEFAULT_BASE_URL = "https://www.justice01.com";
const DEFAULT_DELAY_MS = 900;
const DEFAULT_TIMEOUT_MS = 30000;
const DEFAULT_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const ALLOWED_HOSTS = new Set(info.hosts);
const SALES_SUFFIX_RE = /[_-](?:DVD|BLU-?RAY|BD|DL|DOWNLOAD|WEB|RENTAL)$/i;
const CODE_RE =
  /^(?:(?:JUSTICE|GUILTY)\d{1,2}(?:ST|ND|RD|TH)\d{1,3}|(?:JUSTICE|GUILTY)\d{1,3}|(?:JUSTICE|GUILTY)\d{1,2}(?:ST|ND|RD|TH)BEST.+)$/;
const EXCLUDED_TITLE_RE = /新発売|アンケート|特典|購入者|フォーム|フェア|リニューアル|Top使用中|使用中|レビュー/;
const JACKET_ALT_RE = /^(?:JUS|JUSTICE|GUILTY)/i;
const MAX_RESULTS = 30;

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
  divide: "÷",
  yen: "¥",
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

function pushUnique(list, value) {
  const text = collapseWhitespace(value);
  if (text && !list.includes(text)) list.push(text);
  return list;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// ---------- 番号 ----------

/**
 * 归一化 JUSTICE / GUILTY 番号：大写，去掉空格与销售后缀，并把标题写法
 * 「JUSTICE18(5th)」转成站内商品编号写法「JUSTICE5TH18」。
 */
export function normalizeCode(value) {
  let text = String(value ?? "").normalize("NFKC").trim();
  text = text.replace(/[\s\u3000]+/g, "");
  while (SALES_SUFFIX_RE.test(text)) text = text.replace(SALES_SUFFIX_RE, "");
  // 站外文件名可能写成 GUILTY-4TH-06 / JUSTICE_5TH_18，分隔符一律去掉。
  text = text.replace(/[-_]+/g, "");
  let match = /^(JUSTICE|GUILTY)(\d{1,3})\((\d{1,2})(ST|ND|RD|TH)\)$/i.exec(text);
  if (match) {
    return `${match[1]}${match[3]}${match[4]}${match[2].padStart(2, "0")}`.toUpperCase();
  }
  text = text.toUpperCase();
  match = /^(JUSTICE|GUILTY)(\d{1,2})(ST|ND|RD|TH)(BEST.+)$/.exec(text);
  if (match) return `${match[1]}${match[2]}${match[3]}${match[4]}`;
  match = /^(JUSTICE|GUILTY)(\d{1,2})(ST|ND|RD|TH)(\d{1,3})$/.exec(text);
  if (match) return `${match[1]}${match[2]}${match[3]}${match[4].padStart(2, "0")}`;
  match = /^(JUSTICE|GUILTY)(\d{1,3})$/.exec(text);
  if (match) return `${match[1]}${match[2].padStart(2, "0")}`;
  // 站内文章 slug 是新标题的连写：JUSTICE18(5th) → justice185th、GUILTY06(4th) → guilty064th。
  match = /^(JUSTICE|GUILTY)(\d{1,3})(\d{1,2})(ST|ND|RD|TH)$/.exec(text);
  if (match) return `${match[1]}${match[3]}${match[4]}${match[2].padStart(2, "0")}`;
  return text;
}

/** 仅当输入能完整解析成作品番号时返回归一化番号，否则返回空串。 */
export function parseCode(value) {
  const code = normalizeCode(value);
  return CODE_RE.test(code) ? code : "";
}

function codeFromTitle(title) {
  const text = collapseWhitespace(decodeEntities(title)).normalize("NFKC");
  if (!text || EXCLUDED_TITLE_RE.test(text)) return "";
  return parseCode(text);
}

/** 把查询词转成 WordPress 搜索词：番号会拆出标题写法（JUSTICE5TH18 → JUSTICE18）。 */
function queryVariants(query) {
  const raw = collapseWhitespace(query);
  const code = parseCode(raw);
  const variants = [];
  const add = (value) => {
    const text = collapseWhitespace(value);
    if (text && !variants.includes(text)) variants.push(text);
  };
  if (code) {
    const ordinal = /^(JUSTICE|GUILTY)(\d{1,2})(ST|ND|RD|TH)(\d{1,3})$/.exec(code);
    if (ordinal) {
      // 新标题写法保留前导零（GUILTY06(4th)），也试一次去零写法（JUSTICE18）。
      add(`${ordinal[1]}${ordinal[4]}`);
      if (String(Number(ordinal[4])) !== ordinal[4]) add(`${ordinal[1]}${Number(ordinal[4])}`);
      add(code);
      add(`${ordinal[1]}${ordinal[2]}${ordinal[3]}`);
    } else {
      add(raw);
      add(code);
    }
  } else {
    add(raw);
  }
  return variants;
}

// ---------- 编码 ----------

function normalizeCharsetLabel(label) {
  const value = String(label ?? "")
    .trim()
    .toLowerCase()
    .replace(/^["']+|["']+$/g, "");
  if (!value) return "";
  if (/^(shift[_-]?jis|sjis|x-sjis|ms_kanji|csshiftjis|windows-31j|cp932)$/.test(value)) return "shift_jis";
  if (/^(euc[_-]?jp|cseucpkdfmtjapanese)$/.test(value)) return "euc-jp";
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
  let contentType = "";
  try {
    if (response && response.headers && typeof response.headers.get === "function") {
      contentType = response.headers.get("content-type") || "";
    }
  } catch {
    contentType = "";
  }
  if (response && typeof response.arrayBuffer === "function") {
    const buffer = await response.arrayBuffer();
    return decodeHtml(new Uint8Array(buffer), contentType);
  }
  if (response && typeof response.text === "function") return await response.text();
  throw new Error("JUSTICE 请求失败：响应无效");
}

// ---------- HTML 取字段 ----------

function bestImageSource(attrs) {
  const candidates = [
    getAttribute(attrs, "data-src"),
    getAttribute(attrs, "data-original"),
    getAttribute(attrs, "data-lazy-src"),
    getAttribute(attrs, "src"),
  ];
  for (const candidate of candidates) {
    const value = String(candidate ?? "").trim();
    if (!value || /^data:/i.test(value) || /blank\.gif$/i.test(value) || /no-image/i.test(value)) continue;
    return value;
  }
  return "";
}

function metaValue(html, key) {
  const tags = String(html ?? "").match(/<meta\b[^>]*>/gi) || [];
  for (const tag of tags) {
    const attrs = tag.replace(/^<meta\b/i, "").replace(/\/?>$/, "");
    const name = getAttribute(attrs, "property") || getAttribute(attrs, "name");
    if (name.toLowerCase() === key.toLowerCase()) return getAttribute(attrs, "content");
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
      title: getAttribute(match[1], "title"),
      className: getAttribute(match[1], "class"),
      text: htmlToText(match[2]),
    });
  }
  return anchors;
}

function splitTags(value) {
  return String(value ?? "")
    .split(/[,、，]/)
    .map((part) => collapseWhitespace(part))
    .filter(Boolean);
}

function prefixFromCode(code) {
  const match = /^(JUSTICE|GUILTY)/.exec(String(code ?? ""));
  return match ? match[1] : "";
}

function seriesFromCode(code) {
  const ordinal = /^(JUSTICE|GUILTY)(\d{1,2})(ST|ND|RD|TH)/.exec(String(code ?? ""));
  if (ordinal) return `${ordinal[1]}${ordinal[2]}${ordinal[3].toLowerCase()}`;
  const prefix = prefixFromCode(code);
  return prefix;
}

function parseDateParts(year, month, day) {
  const y = Number(year);
  const m = Number(month);
  const d = Number(day);
  if (!y || m < 1 || m > 12 || d < 1 || d > 31) return null;
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return null;
  return `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

function htmlFragmentToText(fragment) {
  let text = String(fragment ?? "").replace(/\r\n?/g, "\n");
  text = text.replace(/<!--[\s\S]*?-->/g, " ").replace(/\n/g, " ");
  text = text.replace(/<br\b[^>]*>/gi, "\n");
  text = text.replace(/<[^>]*>/g, "");
  text = decodeEntities(text).replace(/\u00a0/g, " ");
  const lines = text.split("\n").map((line) => line.replace(/[ \t\f\v]+/g, " ").trim());
  while (lines.length && !lines[0]) lines.shift();
  while (lines.length && !lines[lines.length - 1]) lines.pop();
  return lines.join("\n").replace(/\n{3,}/g, "\n\n");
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

// ---------- 搜索页 ----------

function cardToWork(anchor, baseUrl) {
  const title = collapseWhitespace(anchor.title || "");
  const code = codeFromTitle(title);
  if (!code) return null;
  const href = resolveHttpUrl(anchor.href, baseUrl);
  if (!href) return null;
  let url;
  try {
    url = new URL(href);
  } catch {
    return null;
  }
  if (!ALLOWED_HOSTS.has(url.hostname.toLowerCase())) return null;

  const inner = anchor.html;
  const postMatch = /\bid\s*=\s*["']post-(\d+)["']/i.exec(inner);
  const postId = postMatch ? postMatch[1] : "";

  const categories = [];
  for (const match of inner.matchAll(/<span\b[^>]*class\s*=\s*["'][^"']*\bentry-category\b[^"']*["'][^>]*>([\s\S]*?)<\/span>/gi)) {
    pushUnique(categories, htmlToText(match[1]));
  }
  if (!categories.length) {
    for (const match of inner.matchAll(/<span\b[^>]*class\s*=\s*["'][^"']*\bcat-label\b[^"']*["'][^>]*>([\s\S]*?)<\/span>/gi)) {
      pushUnique(categories, htmlToText(match[1]));
    }
  }

  const img = /<img\b([^>]*)>/i.exec(inner);
  const coverUrl = img ? resolveHttpUrl(bestImageSource(img[1]), baseUrl) : "";

  const snippetMatch = /<div\b[^>]*class\s*=\s*["'][^"']*\bentry-card-snippet\b[^"']*["'][^>]*>([\s\S]*?)<\/div>/i.exec(inner);
  const snippet = snippetMatch ? htmlToText(snippetMatch[1]) : "";
  const label = prefixFromCode(code);
  const series = categories.find((item) => /^(JUSTICE|GUILTY)\d/i.test(item)) || seriesFromCode(code);

  const slug = url.pathname.replace(/^\/+|\/+$/g, "");
  return baseWork({
    externalId: postId || slug,
    sourceUrl: href,
    code,
    title,
    originalTitle: title,
    studio: "JUSTICE",
    label,
    series,
    coverUrl,
    tags: categories,
    raw: { postId, slug, listing: "search", categories, snippet },
  });
}

// ---------- 详情页 ----------

function extractArticle(html) {
  const start = html.search(/<article\b/i);
  if (start < 0) return "";
  const end = html.indexOf("</article>", start);
  return end > start ? html.slice(start, end + 10) : html.slice(start);
}

function extractSliderImages(region, baseUrl) {
  const images = [];
  const pattern = /<img\b([^>]*\bclass\s*=\s*["'][^"']*\bsp-image\b[^"']*["'][^>]*)>/gi;
  let match;
  while ((match = pattern.exec(region)) !== null) {
    const attrs = match[1];
    const alt = collapseWhitespace(getAttribute(attrs, "alt"));
    const src = bestImageSource(attrs);
    const url = resolveHttpUrl(src, baseUrl);
    if (!url || images.some((item) => item.url === url)) continue;
    images.push({ url, alt });
  }
  return images;
}

function extractCover(article, html, baseUrl) {
  let firstJacket = "";
  const figurePattern = /<figure\b[^>]*>([\s\S]*?)<\/figure>/gi;
  let match;
  while ((match = figurePattern.exec(article)) !== null) {
    const inner = match[1];
    const caption = /<figcaption\b[^>]*>([\s\S]*?)<\/figcaption>/i.exec(inner);
    const captionText = caption ? htmlToText(caption[1]) : "";
    if (!/ジャケット/i.test(captionText)) continue;
    const img = /<img\b([^>]*)>/i.exec(inner);
    if (!img) continue;
    const url = resolveHttpUrl(bestImageSource(img[1]), baseUrl);
    if (!url) continue;
    if (/ジャケット\s*A/i.test(captionText)) return url;
    if (!firstJacket) firstJacket = url;
  }
  if (firstJacket) return firstJacket;

  const slider = extractSliderImages(article, baseUrl);
  if (slider.length) return slider[0].url;
  return resolveHttpUrl(metaValue(html, "og:image"), baseUrl);
}

function extractParagraphs(contentHtml) {
  const paragraphs = [];
  const pattern = /<p\b[^>]*>([\s\S]*?)<\/p>/gi;
  let match;
  while ((match = pattern.exec(contentHtml)) !== null) {
    const text = htmlFragmentToText(match[1]);
    if (!text) continue;
    if (/^価格\s*[:：]/.test(text)) continue;
    if (/^特典ディスクはなくなり次第/.test(text)) continue;
    paragraphs.push(text);
  }
  return paragraphs;
}

function cleanActorName(value) {
  let name = collapseWhitespace(value)
    .replace(/^(?:Act\s*\d*|出演(?:モデル)?|モデル|メイン(?:モデル)?|ゲスト)\s*[:：]?\s*/i, "")
    .replace(/^[（(【\[]+|[）)】\]]+$/g, "")
    .trim();
  if (!name || name.length > 30) return "";
  if (/Bonus|Track|特典|ジャケット|商品|価格|円|収録|レビュー/i.test(name)) return "";
  // 旧作品页会把「単品」「100パーセット」等商品规格也写成【】标题，不能当演员。
  if (/単品|セット|パック|BOX|ボックス|送料|無料|限定|付き|なし|あり|購入|DVD/i.test(name)) return "";
  if (/^(?:JUSTICE|GUILTY)\d/i.test(name)) return "";
  return name;
}

function extractActors(contentHtml, contentText) {
  const names = [];
  const headingPattern = /<h([2-4])\b[^>]*>([\s\S]*?)<\/h\1>/gi;
  let match;
  while ((match = headingPattern.exec(contentHtml)) !== null) {
    const heading = htmlToText(match[2]);
    if (!/^(?:Act\s*\d*|出演|モデル|メイン)/i.test(heading) && !/【/.test(heading)) continue;
    for (const bracket of heading.matchAll(/【([^】]{1,40})】/g)) {
      const name = cleanActorName(bracket[1]);
      if (name) pushUnique(names, name);
    }
  }
  if (!names.length) {
    const fallback = /出演(?:モデル)?\s*[:：]\s*([^\n]{1,120})/.exec(contentText);
    if (fallback) {
      for (const part of fallback[1].split(/[、,，\/／]+/)) {
        const name = cleanActorName(part);
        if (name) pushUnique(names, name);
      }
    }
  }
  return names;
}

function extractReleaseDate(contentText, publishedIso) {
  const text = String(contentText ?? "").normalize("NFKC");
  const release = /(\d{1,2})月(\d{1,2})日発売/.exec(text);
  if (!release) return null;
  const published = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(publishedIso ?? ""));
  const publishedYear = published ? Number(published[1]) : null;
  const yearMatch = /(20\d{2})年[\s\S]{0,300}?\d{1,2}月\d{1,2}日発売/.exec(text.slice(0, 2000));
  let year = yearMatch ? Number(yearMatch[1]) : publishedYear;
  if (!year) return null;

  let date = new Date(Date.UTC(year, Number(release[1]) - 1, Number(release[2])));
  if (
    published &&
    date.getTime() <
      Date.UTC(Number(published[1]), Number(published[2]) - 1, Number(published[3])) - 45 * 24 * 3600 * 1000
  ) {
    // 跨年预告（例如 12 月发布「1月8日発売」）→ 推到下一年。
    year += 1;
    date = new Date(Date.UTC(year, Number(release[1]) - 1, Number(release[2])));
  }
  return parseDateParts(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate());
}

function extractRuntime(contentText) {
  const text = String(contentText ?? "").normalize("NFKC");
  const full = /(\d+)\s*時間\s*(\d+)\s*分/.exec(text);
  if (full) return Number(full[1]) * 60 + Number(full[2]);
  const minutes = /収録時間\s*[:：]\s*(\d+)\s*分/.exec(text);
  if (minutes) return Number(minutes[1]) || null;
  return null;
}

function extractTags(article, html, code) {
  const tags = [];
  const keywords = metaValue(html, "keywords");
  for (const part of splitTags(keywords)) pushUnique(tags, part);
  if (!tags.length) {
    const articleTag = /<article\b[^>]*\bclass\s*=\s*["']([^"']*)["']/i.exec(article);
    const classes = articleTag ? articleTag[1] : "";
    for (const match of classes.matchAll(/\bcategory-([a-z0-9-]+)-post\b/gi)) {
      const tag = match[1].replace(/-/g, " ");
      pushUnique(tags, tag.replace(/^(justice|guilty)/i, (prefix) => prefix.toUpperCase()));
    }
  }
  if (!tags.length) {
    const prefix = prefixFromCode(code);
    if (prefix) pushUnique(tags, prefix);
  }
  return tags;
}

function extractSeries(tags, code) {
  const fromTags = tags.find((tag) => /^(JUSTICE|GUILTY)\d/i.test(tag));
  if (fromTags) return fromTags;
  return seriesFromCode(code);
}

function parseDetailHtml(html, { baseUrl, requestedUrl }) {
  const article = extractArticle(html);
  if (!article) throw new Error("JUSTICE 页面不是公开作品详情页（缺少 article 结构）");

  const titleMatch = /<h1\b[^>]*class\s*=\s*["'][^"']*\bentry-title\b[^"']*["'][^>]*>([\s\S]*?)<\/h1>/i.exec(article);
  const title = titleMatch ? htmlToText(titleMatch[1]) : htmlToText(metaValue(html, "og:title"));
  if (!title || EXCLUDED_TITLE_RE.test(title)) {
    throw new Error(`JUSTICE 页面不是公开作品详情页：${title || requestedUrl}`);
  }
  const code = codeFromTitle(title);
  if (!code) throw new Error(`JUSTICE 页面无法识别作品番号：${title}`);

  const postMatch = /\bid\s*=\s*["']post-(\d+)["']/i.exec(article);
  const postId = postMatch ? postMatch[1] : "";
  const canonical = /<link\b[^>]*\brel\s*=\s*["']canonical["'][^>]*\bhref\s*=\s*["']([^"']+)["']/i.exec(html);
  const canonicalHref = canonical ? resolveHttpUrl(decodeEntities(canonical[1]), baseUrl) : "";
  const sourceUrl = canonicalHref || requestedUrl || (postId ? new URL(`/?p=${postId}`, baseUrl).href : "");

  const contentStart = article.search(/<div\b[^>]*class\s*=\s*["'][^"']*\bentry-content\b/i);
  const contentHtml = contentStart >= 0 ? article.slice(contentStart) : article;
  const paragraphs = extractParagraphs(contentHtml);
  const plot = paragraphs.join("\n\n");
  const contentText = collapseWhitespace(htmlToText(contentHtml));

  const publishedIso = metaValue(html, "article:published_time");
  const timeMatch = /<time\b[^>]*datetime\s*=\s*["']([^"']+)["']/i.exec(article);
  const releaseDate = extractReleaseDate(contentText, publishedIso || (timeMatch ? timeMatch[1] : ""));

  const slider = extractSliderImages(article, baseUrl);
  const sampleImages = [];
  for (const item of slider) {
    if (JACKET_ALT_RE.test(item.alt)) continue;
    pushUnique(sampleImages, item.url);
  }
  const coverUrl = extractCover(article, html, baseUrl);
  const filteredSamples = sampleImages.filter((url) => url !== coverUrl);

  const tags = extractTags(article, html, code);
  const series = extractSeries(tags, code);
  const label = prefixFromCode(code);
  const actors = extractActors(contentHtml, contentText);
  const priceMatch = /価格\s*[:：]\s*([\d,]+)\s*円/.exec(contentText);
  const shopProductIds = [];
  for (const match of article.matchAll(/\/shop\/products\/add_cart\/(\d+)/gi)) {
    const id = match[1];
    if (!shopProductIds.includes(id)) shopProductIds.push(id);
  }

  return baseWork({
    externalId: postId || sourceUrl,
    sourceUrl,
    code,
    title,
    originalTitle: title,
    plot,
    releaseDate,
    runtime: extractRuntime(contentText),
    studio: "JUSTICE",
    label,
    series,
    coverUrl,
    fanartUrl: filteredSamples[0] || "",
    sampleImages: filteredSamples,
    actors: actors.map((name) => ({ name })),
    tags,
    raw: {
      postId,
      pageType: "review",
      access: "public",
      publishedAt: publishedIso || (timeMatch ? timeMatch[1] : ""),
      price: priceMatch ? Number(priceMatch[1].replace(/,/g, "")) : null,
      shopProductIds,
      categories: tags,
    },
  });
}

// ---------- 商城页（作品详情 URL 的兼容入口） ----------

function parseShopSummary(html, baseUrl) {
  const heading = /<h2\b[^>]*class\s*=\s*["'][^"']*\bec-headingTitle\b[^"']*["'][^>]*>([\s\S]*?)<\/h2>/i.exec(html);
  const title = heading ? htmlToText(heading[1]) : htmlToText(metaValue(html, "og:title"));
  const image = /<div\b[^>]*class\s*=\s*["'][^"']*\bslide-item\b[^"']*["'][^>]*>[\s\S]*?<img\b([^>]*)>/i.exec(html);
  const coverUrl = image ? resolveHttpUrl(bestImageSource(image[1]), baseUrl) : "";
  return { title, coverUrl };
}

// ---------- 参数与引用 ----------

function normalizeBaseUrl(value) {
  const raw =
    value === undefined || value === null || String(value).trim() === "" ? DEFAULT_BASE_URL : String(value).trim();
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("JUSTICE 的 baseUrl 不是有效 URL");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("JUSTICE 的 baseUrl 仅支持 http/https");
  }
  url.hash = "";
  url.search = "";
  return url.href.replace(/\/+$/, "");
}

function normalizeLimit(value) {
  if (value === undefined) return 8;
  const number = Number(value);
  if (Number.isNaN(number) || number <= 0) return 0;
  if (!Number.isFinite(number)) return MAX_RESULTS;
  return Math.min(MAX_RESULTS, Math.floor(number));
}

function postDescriptor(id) {
  return {
    type: "post",
    postId: String(id),
    url: new URL(`/?p=${encodeURIComponent(id)}`, `${DEFAULT_BASE_URL}/`).href,
    cacheKey: `post:${id}`,
  };
}

function parseRef(ref, baseUrl) {
  let value = ref;
  if (value && typeof value === "object") value = value.sourceUrl || value.url || value.externalId || "";
  if (typeof value === "number" && Number.isInteger(value) && value > 0) {
    return { ...postDescriptor(value), url: new URL(`/?p=${value}`, `${baseUrl}/`).href };
  }
  if (typeof value !== "string") throw new TypeError("JUSTICE 需要作品番号、外链 ID 或详情页 URL 字符串");
  const trimmed = value.trim();
  if (!trimmed) throw new Error("JUSTICE 需要作品番号、外链 ID 或详情页 URL");

  if (/^\d{1,9}$/.test(trimmed)) {
    return { ...postDescriptor(trimmed), url: new URL(`/?p=${trimmed}`, `${baseUrl}/`).href };
  }

  const looksLikeUrl =
    /^[a-z][a-z0-9+.-]*:/i.test(trimmed) || trimmed.startsWith("/") || trimmed.startsWith("?") || trimmed.includes("justice01.com");
  if (looksLikeUrl) {
    const url = safeUrl(trimmed, `${baseUrl}/`);
    if (!url) throw new Error(`无效的 JUSTICE 详情页 URL：${trimmed}`);
    if (!supportsUrl(url.href)) {
      throw new Error("仅支持 www.justice01.com / justice01.com 域名的 JUSTICE 页面");
    }
    const p = String(url.searchParams.get("p") ?? "").trim();
    if (/^\d{1,9}$/.test(p)) {
      return { type: "post", postId: p, url: url.href, cacheKey: `post:${p}` };
    }
    if (url.searchParams.has("s")) throw new Error("JUSTICE 搜索页 URL 不是作品详情页");
    const shop = /^\/shop\/products\/detail\/(\d+)\/?$/i.exec(url.pathname);
    if (shop) return { type: "shop", shopId: shop[1], url: url.href, cacheKey: `shop:${shop[1]}` };
    if (url.pathname === "/" || url.pathname === "" || /^\/shop(\/|$)/i.test(url.pathname)) {
      throw new Error("仅支持 JUSTICE 作品详情页 URL（如 /justice185th/）");
    }
    return { type: "page", url: url.href, cacheKey: `url:${url.href}` };
  }

  const code = parseCode(trimmed);
  if (code) return { type: "code", code };
  if (/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(trimmed)) {
    return { type: "page", url: new URL(`/${trimmed}/`, `${baseUrl}/`).href, cacheKey: `url:${new URL(`/${trimmed}/`, `${baseUrl}/`).href}` };
  }
  throw new Error(`无效的 JUSTICE 作品引用：${trimmed}`);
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
  const qCode = parseCode(query);
  const wCode = work.code;
  const title = fold(work.title);
  const titleCompact = compact(work.title);
  const snippet = fold(work.raw && work.raw.snippet);
  let score = 0;

  if (qCode && wCode) {
    if (qCode === wCode) score += 1500;
    else if (compact(qCode) === compact(wCode)) score += 1400;
  }
  if (title === q || (qCompact && titleCompact === qCompact)) score += 1000;
  else if (title.startsWith(q) || (qCompact && titleCompact.startsWith(qCompact))) score += 720;
  else if (title.includes(q) || (qCompact && titleCompact.includes(qCompact))) score += 520;
  if (snippet.includes(q)) score += 160;
  for (const tag of work.tags || []) {
    const tagText = fold(tag);
    if (tagText && (tagText === q || tagText.includes(q))) score += 100;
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
  if (!Number.isFinite(delayMs) || delayMs < 0) throw new RangeError("JUSTICE 的 delayMs 必须是非负数字");
  const timeoutMs = opts.timeoutMs === undefined ? DEFAULT_TIMEOUT_MS : Number(opts.timeoutMs);
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) throw new RangeError("JUSTICE 的 timeoutMs 必须是正数");
  const fetchImpl = opts.fetchImpl === undefined ? globalThis.fetch : opts.fetchImpl;
  if (typeof fetchImpl !== "function") throw new TypeError("JUSTICE 需要可用的 fetchImpl");
  const userAgent = opts.userAgent === undefined || opts.userAgent === null ? DEFAULT_USER_AGENT : String(opts.userAgent);
  const cache =
    opts.cache && typeof opts.cache.get === "function" && typeof opts.cache.set === "function" ? opts.cache : new Map();

  const cacheKey = (kind, id) => `justice:${baseUrl}:${kind}:${id}`;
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
          timeoutSec: Math.max(3, Math.ceil(timeoutMs / 1000)),
        });
        if (!response) throw new Error("JUSTICE 请求失败：响应无效");
        if (
          response.ok === false ||
          (typeof response.status === "number" && (response.status < 200 || response.status >= 300))
        ) {
          const detail = response.statusText ? ` ${response.statusText}` : "";
          const error = new Error(`JUSTICE 请求失败：HTTP ${response.status}${detail}`);
          error.status = response.status;
          throw error;
        }
        return await readHtml(response);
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

  function searchUrlFor(keyword) {
    const url = new URL("/", `${baseUrl}/`);
    url.searchParams.set("s", keyword);
    return url.href;
  }

  async function fetchSearchCards(variant) {
    const key = cacheKey("search", variant);
    const cached = cache.get(key);
    if (Array.isArray(cached)) return cached.map((card) => ({ ...card }));
    const html = await request(searchUrlFor(variant));
    if (/class\s*=\s*["'][^"']*\bposts-not-found\b/i.test(html)) {
      cache.set(key, []);
      return [];
    }
    const cards = [];
    for (const anchor of extractAnchors(html)) {
      if (!/\bentry-card-wrap\b/.test(anchor.className)) continue;
      const work = cardToWork(anchor, baseUrl);
      if (!work) continue;
      cards.push(work);
    }
    cache.set(key, cards);
    return cards.map((card) => cloneWork(card));
  }

  async function loadSummaries(query) {
    const key = cacheKey("list", query);
    const cached = cache.get(key);
    if (Array.isArray(cached)) return cached.map(cloneWork);

    const wantedCode = parseCode(query);
    let summaries = [];
    for (const variant of queryVariants(query)) {
      const candidates = await fetchSearchCards(variant);
      if (wantedCode) {
        const exact = candidates.filter((work) => work.code === wantedCode);
        if (exact.length) {
          summaries = exact;
          break;
        }
      } else if (candidates.length) {
        summaries = candidates;
        break;
      }
    }
    cache.set(key, summaries);
    return summaries.map(cloneWork);
  }

  async function fetchDetailBySummary(summary) {
    const postId = (summary.raw && summary.raw.postId) || summary.externalId;
    const key = cacheKey("detail", `post:${postId}`);
    const cached = cache.get(key);
    if (cached) return cloneWork(cached);
    const html = await request(summary.sourceUrl);
    const work = parseDetailHtml(html, { baseUrl, requestedUrl: summary.sourceUrl });
    cache.set(key, work);
    const urlKey = cacheKey("detail", `url:${work.sourceUrl}`);
    if (work.sourceUrl) cache.set(urlKey, work);
    return cloneWork(work);
  }

  async function fetchDetailByDescriptor(descriptor) {
    if (descriptor.type === "code") {
      const summaries = await loadSummaries(descriptor.code);
      if (!summaries.length) throw new Error(`JUSTICE 未找到番号：${descriptor.code}`);
      return fetchDetailBySummary(summaries[0]);
    }
    if (descriptor.type === "shop") {
      const html = await request(descriptor.url);
      const shop = parseShopSummary(html, baseUrl);
      const code = codeFromTitle(shop.title) || codeFromTitle(shop.title.replace(/\s*[AB]$/i, ""));
      if (!code) throw new Error(`JUSTICE 商城商品不是作品页：${shop.title || descriptor.shopId}`);
      const summaries = await loadSummaries(code);
      if (!summaries.length) throw new Error(`JUSTICE 未找到商城商品对应作品：${shop.title || code}`);
      return fetchDetailBySummary(summaries[0]);
    }

    const key = cacheKey("detail", descriptor.cacheKey);
    const cached = cache.get(key);
    if (cached) return cloneWork(cached);
    const html = await request(descriptor.url);
    const work = parseDetailHtml(html, { baseUrl, requestedUrl: descriptor.url });
    cache.set(key, work);
    if (work.externalId) cache.set(cacheKey("detail", `post:${work.externalId}`), work);
    return cloneWork(work);
  }

  async function fetchDetail(ref) {
    const descriptor = parseRef(ref, baseUrl);
    return fetchDetailByDescriptor(descriptor);
  }

  async function search(query, searchOptions = {}) {
    const keyword = collapseWhitespace(query === undefined || query === null ? "" : String(query));
    const max = normalizeLimit(searchOptions && searchOptions.limit !== undefined ? searchOptions.limit : 8);
    if (!keyword || max === 0) return [];

    const summaries = await loadSummaries(keyword);
    const top = rankWorks(summaries, keyword).slice(0, max);
    const works = [];
    for (const summary of top) {
      try {
        works.push(await fetchDetailBySummary(summary));
      } catch (error) {
        // 详情不可用时保留搜索页真实线索，不补造字段。
        const fallback = cloneWork(summary);
        fallback.raw = {
          ...fallback.raw,
          detailError: String(error && error.message ? error.message : error),
        };
        works.push(fallback);
      }
    }
    return works;
  }

  return { info, supportsUrl, search, fetchDetail };
}
