// NS-CH（西麻布撮影所）官方适配器。仅使用 Node 内置能力。
//
// 站点实况（2026-12 探测，https://ns-ch.com/ 为 WordPress 站，公开、无登录墙）：
// - 搜索：GET /?s=<关键词>（&page=N，80 条/页）；列表另有 /newlist/、/category/<slug>/。
// - 列表卡片：<div class="post_item" data-id="<postId>">，内含封面 <img> 与标题 alt。
//   卡片外链指向 HUNK CHANNEL（games-af 跳转的 url 参数里带 movie_detail.php?code=NS-####）
//   或 FC2（adult.contents.fc2.com/article/<id>）。
// - 详情：GET /?p=<postId>（canonical /YYYY/MM/DD/<slug>/）。匿名下 single_content 为空：
//   本站只保存标题、封面与分类，不展示正文、演员表、样例图、时长。
// - 元数据：公开 REST /wp-json/wp/v2/posts/<id>?_embed=1 提供标题、日期、分类、特色图、canonical。
// - NS-#### 是 HUNK CHANNEL 上架的西麻布撮影所作品。为补齐发行日、时长、剧情、样例图，
//   卡片有 NS 番号时会读取卡片外链指向的 HUNK CHANNEL 公开详情页（官方购买页）；
//   该步失败时保留本站字段，并在 raw.storeError 标注，绝不伪造。

import { createProvider as createHunkProvider } from "./hunk.js";

export const info = Object.freeze({
  id: "ns_ch",
  name: "NS-CH（西麻布撮影所）",
  homepage: "https://ns-ch.com/",
  description:
    "西麻布撮影所（NS-CH）官方介绍站：WordPress 公开搜索/列表/详情页，卡片含番号（NS-####）、标题与封面；" +
    "详情元数据走公开 REST；NS 番号的发行日、时长、剧情与样例图由外链的 HUNK CHANNEL 官方作品页补全。",
  mode: "按需查询",
  kind: "official",
  hosts: Object.freeze(["ns-ch.com", "www.ns-ch.com"]),
  codePrefixes: Object.freeze(["NS"]),
  titleKeywords: Object.freeze(["西麻布撮影所", "NS-CH", "NS_CH"]),
});

const DEFAULT_BASE_URL = "https://ns-ch.com";
const DEFAULT_STORE_BASE_URL = "https://www.hunk-ch.com";
const DEFAULT_DELAY_MS = 900;
const DEFAULT_TIMEOUT_MS = 30000;
const DEFAULT_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const ALLOWED_HOSTS = new Set(info.hosts);
const MAX_RESULTS = 100;
const PAGE_SIZE = 80;
const BRAND = "西麻布撮影所";
const NS_CODE_RE = /^NS-\d{1,5}$/;
const NS_QUERY_RE = /^NS[-_\s]?(\d{1,5})$/i;
// 这些分类是站点/系列/平台名而不是演员，即使出现在标题里也不当演员。
const NON_ACTOR_CATEGORIES = new Set([
  "西麻布撮影所",
  "hunkchannel",
  "fc2",
  "laxd",
  "mensrush",
  "ko-tube",
  "w",
  "filenumber",
  "バルキーチャンネル",
  "バルキーosaka",
  "s級筋肉男子",
  "最重量級",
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
  text = text.replace(/<br\b[^>]*>/gi, "\n").replace(/<\/(?:p|div|li|h[1-6])\s*>/gi, "\n").replace(/<[^>]*>/g, "");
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

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function padNsDigits(digits) {
  const text = String(digits ?? "");
  return text.length < 3 ? text.padStart(3, "0") : text;
}

// NS 番号比较键：忽略前导零差异（NS-046 / NS-46 视为同一作品）。
function nsCodeKey(value) {
  const match = /^NS[-_\s]?0*(\d+)$/i.exec(String(value ?? "").normalize("NFKC").trim());
  return match ? `NS#${Number(match[1])}` : compact(value);
}

/** 归一化番号：大写、去空白、NS 前缀统一为 NS-####。 */
export function normalizeCode(value) {
  let code = String(value ?? "").normalize("NFKC").trim();
  code = code.replace(/^[\[【「『(（]+|[\]】」』)）]+$/g, "");
  code = code.replace(/[\s\u3000]+/g, "");
  const ns = /^NS[-_]?(\d{1,5})$/i.exec(code);
  if (ns) return `NS-${padNsDigits(ns[1])}`;
  code = code.replace(/[_-](?:DVD|BLU-?RAY|BD|DL|DOWNLOAD|WEB|RENTAL)$/i, "");
  return code.toUpperCase();
}

function compact(value) {
  return String(value ?? "")
    .normalize("NFKC")
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "");
}

function normalizeBaseUrl(value, label) {
  const raw =
    value === undefined || value === null || String(value).trim() === "" ? DEFAULT_BASE_URL : String(value).trim();
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`NS-CH 的 ${label} 不是有效 URL`);
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error(`NS-CH 的 ${label} 仅支持 http/https`);
  }
  url.hash = "";
  url.search = "";
  return url.href.replace(/\/+$/, "");
}

function searchUrlFor(keyword, page, baseUrl) {
  const url = new URL("/", baseUrl);
  url.searchParams.set("s", keyword);
  if (page > 1) url.searchParams.set("page", String(page));
  return url.href;
}

function detailUrlFor(postId, baseUrl) {
  const url = new URL("/", baseUrl);
  url.searchParams.set("p", String(postId));
  return url.href;
}

function restPostUrl(postId, baseUrl) {
  const url = new URL(`/wp-json/wp/v2/posts/${encodeURIComponent(String(postId))}`, baseUrl);
  url.searchParams.set("_embed", "1");
  return url.href;
}

function dateOnly(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value ?? ""));
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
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

function stripBrand(title) {
  return collapseWhitespace(String(title ?? "").replace(/^\s*【[^】]*】\s*/, ""));
}

function titleQueries(title) {
  const cleaned = stripBrand(title).replace(/[。、!！?？]+$/g, "").trim();
  if (!cleaned) return [];
  const tokens = cleaned.split(/\s+/).filter(Boolean);
  const queries = [];
  const add = (value) => {
    const query = collapseWhitespace(value).slice(0, 60);
    if (query && !queries.includes(query)) queries.push(query);
  };
  add(cleaned);
  if (tokens.length > 1) add(tokens[0]);
  if (tokens.length > 1) add(tokens.slice(0, 2).join(" "));
  return queries.slice(0, 3);
}

/** 从卡片外链（可能是 games-af 跳转）解析最终目标与番号。 */
function resolveExternal(href, baseUrl) {
  const original = String(href ?? "").trim();
  const absolute = resolveHttpUrl(original, baseUrl);
  if (!absolute) return { code: "", externalUrl: "", externalHost: "", targetUrl: "" };
  let target = new URL(absolute);
  for (let depth = 0; depth < 3; depth += 1) {
    const nested = target.searchParams.get("url");
    if (!nested) break;
    const next = safeUrl(nested, absolute);
    if (!next || (next.protocol !== "http:" && next.protocol !== "https:")) break;
    target = next;
  }
  const codeParam = target.searchParams.get("code") || target.searchParams.get("product_code") || "";
  const code = codeParam && /^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/.test(codeParam) ? normalizeCode(codeParam) : "";
  return {
    code,
    externalUrl: absolute,
    externalHost: target.hostname.toLowerCase(),
    targetUrl: target.href,
  };
}

function parseCards(html, baseUrl) {
  const cards = [];
  const seen = new Set();
  const blockRe =
    /<div\b[^>]*class\s*=\s*["'][^"']*\bpost_item\b[^"']*["'][^>]*>([\s\S]*?)(?=<div\b[^>]*class\s*=\s*["'][^"']*\bpost_item\b|<\/main\s*>|$)/gi;
  let match;
  while ((match = blockRe.exec(html)) !== null) {
    const headEnd = match[0].indexOf(">");
    const head = headEnd >= 0 ? match[0].slice(0, headEnd + 1) : "";
    const body = match[1];
    const postId = getAttribute(head, "data-id");
    if (!postId || !/^\d{1,9}$/.test(postId) || seen.has(postId)) continue;
    const anchor = /<a\b([^>]*)>([\s\S]*?)<\/a>/i.exec(body);
    const href = anchor ? getAttribute(anchor[1], "href") : "";
    const img = /<img\b([^>]*)>/i.exec(anchor ? anchor[2] : body);
    const imgAttrs = img ? img[1] : "";
    let title = collapseWhitespace(getAttribute(imgAttrs, "alt"));
    if (!title && anchor) title = htmlToText(anchor[2]);
    const src =
      getAttribute(imgAttrs, "src") ||
      getAttribute(imgAttrs, "data-src") ||
      getAttribute(imgAttrs, "data-original");
    const coverUrl = resolveHttpUrl(src, baseUrl);
    if (!title && !coverUrl) continue;
    const external = resolveExternal(href, baseUrl);
    seen.add(postId);
    cards.push({
      postId,
      title,
      coverUrl,
      code: external.code,
      externalUrl: external.externalUrl,
      externalHost: external.externalHost,
    });
  }
  return cards;
}

function summaryWork(card, baseUrl) {
  return baseWork({
    externalId: card.postId,
    sourceUrl: detailUrlFor(card.postId, baseUrl),
    code: card.code || "",
    title: card.title || card.code || "",
    originalTitle: card.title || card.code || "",
    coverUrl: card.coverUrl || "",
    raw: {
      postId: card.postId,
      listing: "search",
      codeSource: card.code ? "listing_link" : "",
      externalUrl: card.externalUrl || "",
      externalHost: card.externalHost || "",
    },
  });
}

function extractPostTerms(data) {
  const terms = [];
  const groups = data && data._embedded ? data._embedded["wp:term"] : null;
  if (!Array.isArray(groups)) return terms;
  for (const group of groups) {
    if (!Array.isArray(group)) continue;
    for (const term of group) {
      if (!term || typeof term !== "object" || term.taxonomy !== "category") continue;
      const name = collapseWhitespace(decodeEntities(String(term.name ?? "")));
      if (name) terms.push({ id: term.id, name, slug: term.slug || "" });
    }
  }
  return terms;
}

function featuredImageUrl(data) {
  try {
    const media = data._embedded["wp:featuredmedia"][0];
    if (!media) return "";
    if (typeof media.source_url === "string" && media.source_url) return media.source_url;
    const full =
      media.media_details && media.media_details.sizes && media.media_details.sizes.full
        ? media.media_details.sizes.full.source_url
        : "";
    return full || "";
  } catch {
    return "";
  }
}

function codeFromSiteTitle(title) {
  const text = String(title ?? "").normalize("NFKC");
  if (!text.includes(BRAND)) return "";
  const match = /(?:No\.?|ＮＯ\.?)\s*(\d{1,5})/i.exec(text);
  return match ? `NS-${padNsDigits(match[1])}` : "";
}

function brandOf(title, code, terms) {
  if (NS_CODE_RE.test(code) || /^【\s*西麻布撮影所/.test(title) || terms.some((term) => term.name === BRAND)) {
    return BRAND;
  }
  return "";
}

function actorNamesFromCategories(terms, title) {
  const titleKey = compact(title);
  const actors = [];
  const seen = new Set();
  for (const term of terms) {
    const name = collapseWhitespace(term.name);
    const key = compact(name);
    if (!name || key.length < 2 || seen.has(key)) continue;
    if (NON_ACTOR_CATEGORIES.has(key)) continue;
    if (!titleKey.includes(key)) continue;
    seen.add(key);
    actors.push({ name });
  }
  return actors;
}

function parseRef(ref, baseUrl) {
  let value = ref;
  if (value && typeof value === "object") value = value.sourceUrl || value.externalId || value.url || "";
  if (typeof value === "number" && Number.isInteger(value) && value > 0) {
    return { kind: "post", postId: String(value) };
  }
  if (typeof value !== "string") throw new TypeError("NS-CH 需要作品 ID、番号或详情页 URL 字符串");
  const trimmed = value.trim();
  if (!trimmed) throw new Error("NS-CH 需要作品 ID、番号或详情页 URL");

  const prefixed = trimmed.replace(/^(?:ns_ch|ns-ch|nsch|ns):/i, "").trim();
  if (prefixed !== trimmed) {
    if (/^\d{1,9}$/.test(prefixed)) return { kind: "post", postId: prefixed };
    if (NS_QUERY_RE.test(prefixed.normalize("NFKC"))) return { kind: "code", code: normalizeCode(prefixed) };
    throw new Error(`无效的 NS-CH 引用：${value}`);
  }
  if (/^\d{1,9}$/.test(trimmed)) return { kind: "post", postId: trimmed };
  if (NS_QUERY_RE.test(trimmed.normalize("NFKC"))) return { kind: "code", code: normalizeCode(trimmed) };

  const looksLikeUrl =
    /^[a-z][a-z0-9+.-]*:/i.test(trimmed) ||
    trimmed.startsWith("/") ||
    trimmed.startsWith("?") ||
    trimmed.includes("wp-json") ||
    /[?&](?:p|page_id)=\d+/i.test(trimmed);
  if (!looksLikeUrl) throw new Error(`无效的 NS-CH 作品引用：${trimmed}`);

  const url = safeUrl(trimmed, baseUrl);
  if (!url) throw new Error(`无效的 NS-CH 详情页 URL：${trimmed}`);
  if (!supportsUrl(url.href)) throw new Error("仅支持 ns-ch.com / www.ns-ch.com 的 NS-CH 详情页");
  const restMatch = /\/wp-json\/wp\/v2\/posts\/(\d+)\/?$/i.exec(url.pathname);
  if (restMatch) return { kind: "post", postId: restMatch[1] };
  const queryId = url.searchParams.get("p") || url.searchParams.get("page_id");
  if (queryId && /^\d{1,9}$/.test(queryId)) return { kind: "post", postId: queryId };
  const permalink = /^\/\d{4}\/\d{2}\/\d{2}\/([^/]+)\/?$/.exec(url.pathname);
  if (permalink) {
    let slug = permalink[1];
    try {
      slug = decodeURIComponent(slug);
    } catch {
      // 保留原样，交给 REST 判断。
    }
    return { kind: "slug", slug, link: url.href };
  }
  throw new Error(`无法识别的 NS-CH 详情页 URL：${trimmed}`);
}

function normalizeLimit(value) {
  if (value === undefined) return 8;
  const number = Number(value);
  if (Number.isNaN(number) || number <= 0) return 0;
  if (!Number.isFinite(number)) return MAX_RESULTS;
  return Math.min(MAX_RESULTS, Math.floor(number));
}

function relevanceScore(card, query) {
  const q = String(query ?? "").normalize("NFKC").trim().toLowerCase();
  const qCompact = compact(query);
  if (!qCompact) return 0;
  const title = String(card.title ?? "").normalize("NFKC").toLowerCase();
  const titleCompact = compact(card.title);
  const codeCompact = compact(card.code);
  let score = 0;
  if (codeCompact && qCompact && codeCompact === qCompact) score += 1400;
  else if (
    codeCompact &&
    qCompact &&
    qCompact.length >= 3 &&
    (qCompact.startsWith("ns") ? codeCompact.startsWith(qCompact) : false)
  ) {
    score += 700;
  }
  if (title) {
    if (title === q || titleCompact === qCompact) score += 1000;
    else if (title.startsWith(q) || (qCompact && titleCompact.startsWith(qCompact))) score += 720;
    else if (title.includes(q) || (qCompact && titleCompact.includes(qCompact))) score += 520;
  }
  const tokens = q.split(/\s+/).filter((token) => compact(token));
  if (tokens.length > 1) {
    for (const token of tokens) {
      const tokenCompact = compact(token);
      if (!tokenCompact || tokenCompact === qCompact) continue;
      if (codeCompact && tokenCompact === codeCompact) score += 160;
      else if (title.includes(token) || titleCompact.includes(tokenCompact)) score += 120;
    }
  }
  return score;
}

function rankCards(cards, query) {
  return cards
    .map((card, index) => ({ card, index, score: relevanceScore(card, query) }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map((entry) => entry.card);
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
  const baseUrl = normalizeBaseUrl(opts.baseUrl, "baseUrl");
  const delayMs = opts.delayMs === undefined ? DEFAULT_DELAY_MS : Number(opts.delayMs);
  if (!Number.isFinite(delayMs) || delayMs < 0) throw new RangeError("NS-CH 的 delayMs 必须是非负数字");
  const timeoutMs = opts.timeoutMs === undefined ? DEFAULT_TIMEOUT_MS : Number(opts.timeoutMs);
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) throw new RangeError("NS-CH 的 timeoutMs 必须是正数");
  const fetchImpl = opts.fetchImpl === undefined ? globalThis.fetch : opts.fetchImpl;
  if (typeof fetchImpl !== "function") throw new TypeError("NS-CH 需要可用的 fetchImpl");
  const userAgent = opts.userAgent === undefined || opts.userAgent === null ? DEFAULT_USER_AGENT : String(opts.userAgent);
  const cache =
    opts.cache && typeof opts.cache.get === "function" && typeof opts.cache.set === "function" ? opts.cache : new Map();
  const storeEnrichment = opts.enrichFromStore === undefined ? true : Boolean(opts.enrichFromStore);
  const storeBaseUrl = normalizeBaseUrl(opts.storeBaseUrl === undefined ? DEFAULT_STORE_BASE_URL : opts.storeBaseUrl, "storeBaseUrl");

  let storeProvider = null;
  function getStore() {
    if (!storeEnrichment) return null;
    if (!storeProvider) {
      storeProvider = createHunkProvider({
        baseUrl: storeBaseUrl,
        delayMs,
        timeoutMs,
        fetchImpl,
        userAgent,
        cache,
      });
    }
    return storeProvider;
  }

  let queue = Promise.resolve();
  let lastFinishedAt = null;
  const cacheKey = (kind, id) => `nsch:${baseUrl}:${kind}:${id}`;
  const cardKey = (postId) => cacheKey("card", postId);

  async function request(url, accept = "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8") {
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
            Accept: accept,
            "Accept-Language": "ja,en;q=0.8",
          },
          redirect: "follow",
          signal: AbortSignal.timeout(timeoutMs),
          timeoutSec: Math.max(3, Math.ceil(timeoutMs / 1000)),
        });
        if (!response || typeof response.text !== "function") {
          throw new Error("NS-CH 请求失败：响应无效");
        }
        const status = Number(response.status || 0);
        if (response.ok === false || (status && (status < 200 || status >= 300))) {
          const detail = response.statusText ? ` ${response.statusText}` : "";
          const error = new Error(`NS-CH 请求失败：HTTP ${status}${detail}`);
          error.status = status;
          throw error;
        }
        return await response.text();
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

  async function loadCards(url) {
    const key = cacheKey("cards", url);
    const cached = cache.get(key);
    if (Array.isArray(cached)) return cached;
    const html = await request(url);
    const cards = parseCards(html, baseUrl);
    cache.set(key, cards);
    for (const card of cards) cache.set(cardKey(card.postId), card);
    return cards;
  }

  async function fetchPost(postId) {
    const url = restPostUrl(postId, baseUrl);
    let text;
    try {
      text = await request(url, "application/json,text/plain,*/*");
    } catch (error) {
      if (error && error.status === 404) {
        const notFound = new Error(`NS-CH 未找到作品：${postId}`);
        notFound.status = 404;
        throw notFound;
      }
      throw error;
    }
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      throw new Error(`NS-CH 详情响应无法解析：${postId}`);
    }
    if (!data || typeof data !== "object" || Array.isArray(data) || !data.title) {
      throw new Error(`NS-CH 未找到作品：${postId}`);
    }
    return data;
  }

  async function lookupCardByTitle(postId, title) {
    for (const query of titleQueries(title)) {
      let cards;
      try {
        cards = await loadCards(searchUrlFor(query, 1, baseUrl));
      } catch {
        continue;
      }
      const hit = cards.find((card) => card.postId === String(postId));
      if (hit) return hit;
    }
    return null;
  }

  async function resolveCardByCode(code) {
    const rawDigits = String(code).replace(/^NS-?/i, "");
    const numericDigits = String(Number(rawDigits));
    const digits = /^\d+$/.test(numericDigits) ? numericDigits : rawDigits;
    try {
      const cards = await loadCards(searchUrlFor(digits, 1, baseUrl));
      const hit = cards.find((card) => nsCodeKey(card.code) === nsCodeKey(code));
      if (hit) return hit;
    } catch {
      // 站内搜索失败时继续尝试官方外链标题。
    }
    const store = getStore();
    if (!store) return null;
    let storeWork;
    try {
      storeWork = await store.fetchDetail(code);
    } catch {
      return null;
    }
    const title = storeWork && storeWork.title ? storeWork.title : "";
    if (!title) return null;
    for (const query of titleQueries(title)) {
      let cards;
      try {
        cards = await loadCards(searchUrlFor(query, 1, baseUrl));
      } catch {
        continue;
      }
      const hit =
        cards.find((card) => nsCodeKey(card.code) === nsCodeKey(code)) ||
        cards.find((card) => compact(card.title) === compact(title)) ||
        cards.find((card) => compact(card.title) === compact(stripBrand(title)));
      if (hit) return hit.code ? hit : { ...hit, code };
    }
    return null;
  }

  async function resolvePostIdBySlug(slug, link) {
    const url = new URL("/wp-json/wp/v2/posts", baseUrl);
    url.searchParams.set("slug", slug);
    url.searchParams.set("_fields", "id,link");
    const text = await request(url.href, "application/json,text/plain,*/*");
    let list;
    try {
      list = JSON.parse(text);
    } catch {
      throw new Error(`NS-CH 详情页响应无法解析：${link}`);
    }
    if (!Array.isArray(list) || !list.length) throw new Error(`NS-CH 未找到详情页：${link}`);
    const wanted = String(link).replace(/\/+$/, "");
    const matched = list.find((item) => String(item && item.link ? item.link : "").replace(/\/+$/, "") === wanted);
    const id = Number((matched || list[0]).id);
    if (!Number.isInteger(id) || id <= 0) throw new Error(`NS-CH 未找到详情页：${link}`);
    return String(id);
  }

  async function buildWorkFromPost(data, hint, postId) {
    const postIdStr = String(postId);
    const title = htmlToText(data.title && data.title.rendered ? data.title.rendered : "") || (hint && hint.title) || "";
    if (!title) throw new Error(`NS-CH 作品 ${postIdStr} 缺少标题`);

    const terms = extractPostTerms(data);
    const categoryNames = terms.map((term) => term.name);
    const postDate = dateOnly(data.date);
    const coverFromRest = featuredImageUrl(data);
    const link =
      typeof data.link === "string" && /^https?:\/\//i.test(data.link) ? data.link : detailUrlFor(postIdStr, baseUrl);

    let code = hint && hint.code ? hint.code : "";
    let codeSource = code ? "listing_link" : "";
    if (!code) {
      const cachedCard = cache.get(cardKey(postIdStr));
      if (cachedCard && cachedCard.code) {
        code = cachedCard.code;
        codeSource = "listing_card_cache";
      }
    }
    if (!code) {
      const derived = codeFromSiteTitle(title);
      if (derived) {
        code = derived;
        codeSource = "title";
      }
    }

    let externalUrl = hint && hint.externalUrl ? hint.externalUrl : "";
    let externalHost = hint && hint.externalHost ? hint.externalHost : "";
    if (!externalUrl) {
      const cachedCard = cache.get(cardKey(postIdStr));
      if (cachedCard && cachedCard.externalUrl) {
        externalUrl = cachedCard.externalUrl;
        externalHost = cachedCard.externalHost || externalHost;
      }
    }
    if (!code && !hint) {
      const card = await lookupCardByTitle(postIdStr, title);
      if (card) {
        if (card.code) {
          code = card.code;
          codeSource = "title_lookup";
        }
        if (!externalUrl && card.externalUrl) {
          externalUrl = card.externalUrl;
          externalHost = card.externalHost || externalHost;
        }
      }
    }

    const contentHtml =
      data.content && typeof data.content.rendered === "string" ? data.content.rendered : "";
    let plot = contentHtml.trim() ? htmlToParagraphs(contentHtml) : "";
    if (!plot && data.excerpt && typeof data.excerpt.rendered === "string") {
      plot = htmlToParagraphs(data.excerpt.rendered);
    }
    const actors = actorNamesFromCategories(terms, title);
    const studio = brandOf(title, code, terms);
    const actorKeys = new Set(actors.map((actor) => actor.name));
    const tags = [];
    for (const name of categoryNames) {
      if (actorKeys.has(name) || name === studio) continue;
      pushUnique(tags, name);
    }

    const codeSourceFinal = codeSource;
    return baseWork({
      externalId: postIdStr,
      sourceUrl: link,
      code,
      title,
      originalTitle: title,
      plot,
      releaseDate: null,
      runtime: null,
      studio,
      label: "",
      series: "",
      director: "",
      rating: null,
      coverUrl: coverFromRest || (hint && hint.coverUrl) || "",
      fanartUrl: "",
      sampleImages: [],
      actors,
      tags,
      raw: {
        postId: postIdStr,
        listing: "rest",
        codeSource: codeSourceFinal,
        wpDate: postDate || "",
        categories: categoryNames,
        externalUrl,
        externalHost,
        contentEmpty: !contentHtml.trim(),
        titleSource: "wp_rest",
      },
    });
  }

  async function enrichFromStore(work) {
    if (!storeEnrichment) return work;
    if (!NS_CODE_RE.test(work.code)) return work;
    let storeWork;
    try {
      storeWork = await getStore().fetchDetail(work.code);
    } catch (error) {
      work.raw.storeEnriched = false;
      work.raw.storeError = String(error && error.message ? error.message : error);
      return work;
    }
    if (!storeWork) return work;
    work.raw.storeEnriched = true;
    work.raw.storeSource = "hunk-ch";
    work.raw.storeUrl = storeWork.sourceUrl || "";
    if (typeof storeWork.title === "string" && storeWork.title) {
      work.raw.storeTitleMatched = compact(storeWork.title) === compact(work.title);
    }
    if (!work.plot && storeWork.plot) work.plot = storeWork.plot;
    if (!work.releaseDate && storeWork.releaseDate) work.releaseDate = storeWork.releaseDate;
    if (!work.runtime && storeWork.runtime) work.runtime = storeWork.runtime;
    if (!work.studio && storeWork.studio) work.studio = storeWork.studio;
    if (!work.label && storeWork.label) work.label = storeWork.label;
    if (!work.series && storeWork.series) work.series = storeWork.series;
    if (!work.director && storeWork.director) work.director = storeWork.director;
    if (work.rating === null && storeWork.rating !== null && storeWork.rating !== undefined) {
      work.rating = storeWork.rating;
    }
    if (storeWork.coverUrl) work.coverUrl = storeWork.coverUrl;
    if (storeWork.fanartUrl) work.fanartUrl = storeWork.fanartUrl;
    else if (Array.isArray(storeWork.sampleImages) && storeWork.sampleImages.length) {
      work.fanartUrl = storeWork.sampleImages[0];
    }
    if (Array.isArray(storeWork.sampleImages) && storeWork.sampleImages.length) {
      work.sampleImages = [...storeWork.sampleImages];
    }
    for (const actor of Array.isArray(storeWork.actors) ? storeWork.actors : []) {
      if (!actor || !actor.name) continue;
      if (!work.actors.some((item) => item.name === actor.name)) work.actors.push({ ...actor });
    }
    for (const tag of Array.isArray(storeWork.tags) ? storeWork.tags : []) pushUnique(work.tags, tag);
    if (!work.title && storeWork.title) {
      work.title = storeWork.title;
      work.originalTitle = storeWork.title;
    }
    if (!work.code && storeWork.code) work.code = storeWork.code;
    return work;
  }

  async function fetchDetailInternal(postId, hint = null) {
    const key = cacheKey("detail", postId);
    const cached = cache.get(key);
    if (cached) return cloneWork(cached);
    const data = await fetchPost(postId);
    const work = await buildWorkFromPost(data, hint, postId);
    await enrichFromStore(work);
    cache.set(key, work);
    return cloneWork(work);
  }

  async function fetchDetail(ref) {
    const parsed = parseRef(ref, baseUrl);
    if (parsed.kind === "post") return fetchDetailInternal(parsed.postId, null);
    if (parsed.kind === "code") {
      const card = await resolveCardByCode(parsed.code);
      if (!card) throw new Error(`NS-CH 未找到番号：${parsed.code}`);
      return fetchDetailInternal(card.postId, card);
    }
    if (parsed.kind === "slug") {
      const postId = await resolvePostIdBySlug(parsed.slug, parsed.link);
      return fetchDetailInternal(postId, null);
    }
    throw new Error("无效的 NS-CH 引用");
  }

  async function search(query, searchOptions = {}) {
    const keyword = collapseWhitespace(query === undefined || query === null ? "" : String(query));
    const max = normalizeLimit(searchOptions && searchOptions.limit !== undefined ? searchOptions.limit : 8);
    if (!keyword || max === 0) return [];

    const normalized = keyword.normalize("NFKC");
    if (NS_QUERY_RE.test(normalized)) {
      const code = normalizeCode(normalized);
      const card = await resolveCardByCode(code);
      if (!card) return [];
      try {
        return [await fetchDetailInternal(card.postId, card)];
      } catch (error) {
        const fallback = summaryWork(card, baseUrl);
        fallback.raw.detailError = String(error && error.message ? error.message : error);
        return [fallback];
      }
    }

    const cards = [];
    const seenPost = new Set();
    const seenCode = new Set();
    const pages = Math.min(2, Math.max(1, Math.ceil(max / PAGE_SIZE)));
    for (let page = 1; page <= pages; page += 1) {
      let pageCards;
      try {
        pageCards = await loadCards(searchUrlFor(keyword, page, baseUrl));
      } catch (error) {
        if (page > 1) break;
        throw error;
      }
      if (!pageCards.length) break;
      for (const card of pageCards) {
        if (seenPost.has(card.postId)) continue;
        const codeKey = compact(card.code);
        if (codeKey && seenCode.has(codeKey)) continue;
        seenPost.add(card.postId);
        if (codeKey) seenCode.add(codeKey);
        cards.push(card);
      }
      if (pageCards.length < PAGE_SIZE) break;
    }
    if (!cards.length) return [];

    let ranked = rankCards(cards, keyword);
    if (!ranked.length) ranked = cards;
    const works = [];
    for (const card of ranked.slice(0, max)) {
      try {
        works.push(await fetchDetailInternal(card.postId, card));
      } catch (error) {
        const fallback = summaryWork(card, baseUrl);
        fallback.raw.detailError = String(error && error.message ? error.message : error);
        works.push(fallback);
      }
    }
    return works;
  }

  return { info, supportsUrl, search, fetchDetail };
}
