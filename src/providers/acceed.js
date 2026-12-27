// ACCEED（acceed.jp）官网公开页面适配器。仅使用 Node 内置能力。
//
// 2026-12 实测的公开路由：
//   - 搜索/列表：GET /search.php?s=<关键词>&p=<页码>，默认 20 条/页，按发售日倒序。
//     服务端渲染卡片已含番号、标题、封面、标签、演员、简介、价格与格式徽标。
//   - 详情：GET /detail.<CODE>.html 对所有未登录请求统一 302 到 /login.php（会员登录门）。
//     年龄确认只是前端 cookie（fvpphomepage），不是服务端门槛。
// 因此 fetchDetail 把详情 URL / externalId 归一为站内番号，再从公开搜索页取对应卡片；
// 发行日、系列、时长、样例图只存在于登录后的详情页，保持为空并在 raw 标注 detailRestricted。

export const info = Object.freeze({
  id: "acceed_official",
  name: "ACCEED",
  homepage: "https://acceed.jp/",
  description:
    "ACCEED 官网公开作品目录：按关键词检索公开搜索页，解析番号、标题、封面、演员、标签与简介（详情页当前需会员登录）。",
  mode: "按需查询",
  kind: "official",
  hosts: Object.freeze(["acceed.jp", "www.acceed.jp"]),
  codePrefixes: Object.freeze(["ACST", "ACSM", "ACD", "OCON"]),
  titleKeywords: Object.freeze([]),
});

const DEFAULT_BASE_URL = "https://acceed.jp";
const DEFAULT_DELAY_MS = 900;
const DEFAULT_TIMEOUT_MS = 30000;
const DEFAULT_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const ALLOWED_HOSTS = new Set(info.hosts);
const PAGE_SIZE = 20;
const MAX_SEARCH_PAGES = 5;
const CODE_RE = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;
// 详情页番号后缀：多卷 `_1` 与特典 `_TM_1`，用于把展示番号归一到官方主番号。
const CODE_SUFFIX_RE = /_(?:TM_)?\d+$/i;
const DETAIL_PATH_RE = /^\/detail\.([A-Za-z0-9][A-Za-z0-9_-]*)\.html$/i;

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

// 简介保留站内文本的换行；<br> 与原始换行都算语义换行。
function htmlToMultilineText(fragment) {
  let text = String(fragment ?? "").replace(/<!--[\s\S]*?-->/g, "");
  text = text.replace(/\r\n?/g, "\n").replace(/<br\b[^>]*>/gi, "\n");
  text = text.replace(/<[^>]*>/g, "");
  text = decodeEntities(text).replace(/\u00a0/g, " ");
  const lines = text.split("\n").map((line) => line.replace(/[ \t\f\v]+/g, " ").trim());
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
      title: getAttribute(match[1], "title"),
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
  if (!url || (url.protocol !== "http:" && url.protocol !== "https:")) return "";
  return url.href;
}

function pushUnique(list, value) {
  const text = collapseWhitespace(value);
  if (text && !list.includes(text)) list.push(text);
  return list;
}

/** 展示番号：大写并去掉多卷/特典后缀（ACSM295_1 → ACSM295，ACSM355_TM_1 → ACSM355）。 */
export function normalizeCode(productCode) {
  let code = String(productCode ?? "").trim().toUpperCase();
  while (CODE_SUFFIX_RE.test(code)) code = code.replace(CODE_SUFFIX_RE, "");
  return code;
}

function isValidCode(value) {
  return typeof value === "string" && value.length <= 128 && CODE_RE.test(value);
}

function normalizeBaseUrl(value) {
  const raw =
    value === undefined || value === null || String(value).trim() === "" ? DEFAULT_BASE_URL : String(value).trim();
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("ACCEED 的 baseUrl 不是有效 URL");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("ACCEED 的 baseUrl 仅支持 http/https");
  }
  url.hash = "";
  url.search = "";
  return url.href.replace(/\/+$/, "");
}

function searchUrlFor(keyword, baseUrl, page = 1) {
  const url = new URL("/search.php", baseUrl);
  url.searchParams.set("s", keyword);
  if (page > 1) url.searchParams.set("p", String(page));
  return url.href;
}

function detailUrlFor(productCode, baseUrl) {
  return new URL(`/detail.${productCode}.html`, baseUrl).href;
}

export function supportsUrl(url) {
  if (typeof url !== "string" && !(url instanceof URL)) return false;
  const parsed = safeUrl(String(url).trim(), undefined);
  if (!parsed || (parsed.protocol !== "http:" && parsed.protocol !== "https:")) return false;
  if (parsed.username || parsed.password) return false;
  return ALLOWED_HOSTS.has(parsed.hostname.toLowerCase());
}

function parseProductRef(ref, baseUrl) {
  if (typeof ref !== "string") throw new TypeError("ACCEED 需要作品编号或详情页 URL 字符串");
  const value = ref.trim();
  if (!value) throw new Error("ACCEED 需要作品编号或详情页 URL");

  const looksLikeUrl =
    /^[a-z][a-z0-9+.-]*:/i.test(value) ||
    value.startsWith("/") ||
    value.startsWith("./") ||
    /\.html(?:[?#].*)?$/i.test(value) ||
    /(?:^|\/)detail\./i.test(value);

  let productCode = value;
  if (looksLikeUrl) {
    const url = safeUrl(value, baseUrl);
    if (!url) throw new Error(`无效的 ACCEED 作品引用：${value}`);
    if (!supportsUrl(url.href)) throw new Error("仅支持 acceed.jp / www.acceed.jp 域名的 ACCEED 详情页");
    const match = DETAIL_PATH_RE.exec(url.pathname);
    if (!match) throw new Error("仅支持 /detail.<作品编号>.html 详情页 URL");
    productCode = match[1];
  }
  const upper = productCode.toUpperCase();
  if (!isValidCode(upper)) throw new Error(`无效的 ACCEED 作品编号：${productCode}`);
  return upper;
}

function extractLabelBlock(chunk) {
  const block = /<div\b[^>]*class\s*=\s*["'][^"']*\bindex-label\b[^"']*["'][^>]*>([\s\S]*?)<\/div>/i.exec(chunk);
  return block ? block[1] : "";
}

function parseTagText(anchor) {
  const span = /<span\b[^>]*class\s*=\s*["'][^"']*\btaginfo\b[^"']*["'][^>]*>([\s\S]*?)<\/span>/i.exec(anchor.html);
  return collapseWhitespace(span ? htmlToText(span[1]) : anchor.title || anchor.text);
}

function parseImageUrl(chunk, baseUrl) {
  const imageBlock = /<div\b[^>]*class\s*=\s*["'][^"']*\bimage\b[^"']*["'][^>]*>([\s\S]*?)<\/div>/i.exec(chunk);
  const imgMatch = /<img\b([^>]*)>/i.exec(imageBlock ? imageBlock[1] : chunk);
  if (!imgMatch) return "";
  let source = getAttribute(imgMatch[1], "src");
  if (!source || /^data:/i.test(source)) {
    source = getAttribute(imgMatch[1], "data-src") || getAttribute(imgMatch[1], "data-original");
  }
  return resolveHttpUrl(source, baseUrl);
}

function extractCards(html, baseUrl) {
  const works = [];
  const seen = new Set();
  // 每个商品卡片以 <div class="item_img ..."> 开头；split 后每段只含一张卡片。
  const chunks = String(html ?? "").split(/<div\b[^>]*\bclass\s*=\s*["'][^"']*\bitem_img\b[^"']*["'][^>]*>/i);
  for (let index = 1; index < chunks.length; index += 1) {
    const chunk = chunks[index];
    const linkMatch = /href\s*=\s*["'][^"']*\bdetail\.([A-Za-z0-9][A-Za-z0-9_-]*)\.html(?:[?#][^"']*)?["']/i.exec(chunk);
    if (!linkMatch) continue;
    const productCode = linkMatch[1].toUpperCase();
    if (!isValidCode(productCode) || seen.has(productCode)) continue;

    let title = "";
    const titleBlock = /<h6\b[^>]*class\s*=\s*["'][^"']*\boverflow\b[^"']*["'][^>]*>([\s\S]*?)<\/h6>/i.exec(chunk);
    if (titleBlock) title = htmlToText(titleBlock[1]);
    if (!title) {
      const fallback = /<h6\b[^>]*>[\s\S]*?<a\b[^>]*href\s*=\s*["'][^"']*\bdetail\.[^"']*["'][^>]*>([\s\S]*?)<\/a>/i.exec(chunk);
      if (fallback) title = htmlToText(fallback[1]);
    }
    if (!title) continue;

    const badgeMatch = /<div\b[^>]*class\s*=\s*["'][^"']*\bcenter-align\b[^"']*["'][^>]*>([\s\S]*?)<\/div>/i.exec(chunk);
    const format = badgeMatch ? htmlToText(badgeMatch[1]) : "";
    const priceMatch =
      /<span\b[^>]*class\s*=\s*["'][^"']*\bred\b[^"']*["'][^>]*>([\s\S]*?)<\/span>\s*<div\b[^>]*>([\s\S]*?)<\/div>/i.exec(chunk);
    const priceLabel = priceMatch ? htmlToText(priceMatch[1]) : "";
    const priceText = priceMatch ? htmlToText(priceMatch[2]) : "";
    const saleMatch = /<span\b[^>]*class\s*=\s*["'][^"']*\bsale_item\b[^"']*["'][^>]*>([\s\S]*?)<\/span>/i.exec(chunk);
    const saleLabel = saleMatch ? htmlToText(saleMatch[1]) : "";

    const actors = [];
    const tags = [];
    for (const anchor of extractAnchors(extractLabelBlock(chunk))) {
      const url = safeUrl(anchor.href, baseUrl);
      if (!url) continue;
      if (url.searchParams.get("model") === "on") {
        pushUnique(actors, anchor.title || anchor.text);
      } else if (url.searchParams.has("c")) {
        pushUnique(tags, parseTagText(anchor));
      }
    }

    const plotBlock = /<p\b[^>]*class\s*=\s*["'][^"']*\boverflow\b[^"']*["'][^>]*>([\s\S]*?)<\/p>/i.exec(chunk);
    const plot = plotBlock ? htmlToMultilineText(plotBlock[1]) : "";
    const coverUrl = parseImageUrl(chunk, baseUrl);
    const digits = priceText.replace(/[^\d]/g, "");
    const priceYen = digits ? Number(digits) : null;

    const raw = {
      productCode,
      detailUrl: detailUrlFor(productCode, baseUrl),
      detailRestricted: true,
    };
    if (format) raw.format = format;
    if (priceLabel) raw.priceLabel = priceLabel;
    if (priceText) raw.priceText = priceText;
    if (priceYen !== null) raw.priceYen = priceYen;
    if (saleLabel) raw.saleLabel = saleLabel;

    seen.add(productCode);
    works.push({
      source: info.id,
      externalId: productCode,
      sourceUrl: detailUrlFor(productCode, baseUrl),
      code: normalizeCode(productCode),
      title,
      originalTitle: title,
      plot,
      releaseDate: null,
      runtime: null,
      studio: "ACCEED",
      label: "ACCEED",
      series: "",
      director: "",
      rating: null,
      coverUrl,
      fanartUrl: "",
      sampleImages: [],
      actors: actors.map((name) => ({ name })),
      tags,
      raw,
    });
  }
  return works;
}

function fold(value) {
  return String(value ?? "").normalize("NFKC").trim().toLowerCase();
}

function compact(value) {
  return fold(value).replace(/[^\p{L}\p{N}]+/gu, "");
}

// 只用于排序：番号精确 > 番号前缀 > 标题/演员/标签命中。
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
    if (codeQuery.length >= 3 && /^[a-z0-9-]+$/.test(codeQuery) && targetCode.startsWith(codeQuery)) {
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

  for (const actor of work.actors || []) {
    const name = fold(actor.name);
    const nameCompact = compact(actor.name);
    if (!nameCompact) continue;
    if (name === q || nameCompact === qCompact) score += 800;
    else if (name.includes(q) || nameCompact.includes(qCompact)) score += 400;
  }
  for (const tag of work.tags || []) {
    const text = fold(tag);
    const textCompact = compact(tag);
    if (!textCompact) continue;
    if (text === q || textCompact === qCompact) score += 300;
    else if (text.includes(q) || textCompact.includes(qCompact)) score += 150;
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

function normalizeLimit(value) {
  if (value === undefined) return 8;
  const number = Number(value);
  if (Number.isNaN(number) || number <= 0) return 0;
  return Number.isFinite(number) ? Math.floor(number) : Number.MAX_SAFE_INTEGER;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function createProvider(options = {}) {
  const opts = options && typeof options === "object" ? options : {};
  const baseUrl = normalizeBaseUrl(opts.baseUrl);
  const delayMs = opts.delayMs === undefined ? DEFAULT_DELAY_MS : Number(opts.delayMs);
  if (!Number.isFinite(delayMs) || delayMs < 0) throw new RangeError("ACCEED 的 delayMs 必须是非负数字");
  const timeoutMs = opts.timeoutMs === undefined ? DEFAULT_TIMEOUT_MS : Number(opts.timeoutMs);
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) throw new RangeError("ACCEED 的 timeoutMs 必须是正数");
  const fetchImpl = opts.fetchImpl === undefined ? globalThis.fetch : opts.fetchImpl;
  if (typeof fetchImpl !== "function") throw new TypeError("ACCEED 需要可用的 fetchImpl");
  const userAgent = opts.userAgent === undefined || opts.userAgent === null ? DEFAULT_USER_AGENT : String(opts.userAgent);
  const cache =
    opts.cache && typeof opts.cache.get === "function" && typeof opts.cache.set === "function" ? opts.cache : new Map();

  let queue = Promise.resolve();
  let lastFinishedAt = null;
  const cacheKey = (kind, id) => `acceed_official:${baseUrl}:${kind}:${id}`;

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
          throw new Error("ACCEED 请求失败：响应无效");
        }
        if (
          response.ok === false ||
          (typeof response.status === "number" && (response.status < 200 || response.status >= 300))
        ) {
          const detail = response.statusText ? ` ${response.statusText}` : "";
          const error = new Error(`ACCEED 请求失败：HTTP ${response.status}${detail}`);
          error.status = response.status;
          throw error;
        }
        return { text: await response.text(), finalUrl: response.url || url, status: response.status };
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

  async function fetchSearchPage(keyword, page) {
    const key = cacheKey("search", `${keyword}\u0000${page}`);
    const cached = cache.get(key);
    if (Array.isArray(cached)) return cached.map(cloneWork);
    const { text } = await request(searchUrlFor(keyword, baseUrl, page));
    const cards = extractCards(text, baseUrl);
    cache.set(key, cards);
    return cards.map(cloneWork);
  }

  async function findCardByCode(productCode) {
    let cards = await fetchSearchPage(productCode, 1);
    let hit = cards.find((item) => item.externalId === productCode);
    if (hit) return hit;
    // `_TM_1` 之类后缀可能搜不到时，退回主番号再按完整 externalId 精确匹配。
    const base = normalizeCode(productCode);
    if (base && base !== productCode) {
      cards = await fetchSearchPage(base, 1);
      hit = cards.find((item) => item.externalId === productCode);
    }
    return hit || null;
  }

  async function fetchDetail(ref) {
    const externalId = parseProductRef(ref, baseUrl);
    const key = cacheKey("detail", externalId);
    const cached = cache.get(key);
    if (cached) return cloneWork(cached);

    const card = await findCardByCode(externalId);
    if (!card) {
      throw new Error(`ACCEED 未找到作品：${externalId}（详情页需要会员登录，公开搜索页也没有对应卡片）`);
    }
    // 详情页对未登录请求一律 302 到 /login.php；用公开搜索卡片作为详情数据源并留痕。
    const work = cloneWork(card);
    work.raw.detailRestricted = true;
    work.raw.detailFallback = "search";
    cache.set(key, work);
    return cloneWork(work);
  }

  async function search(query, searchOptions = {}) {
    const keyword = query === undefined || query === null ? "" : String(query).trim();
    const max = normalizeLimit(searchOptions && searchOptions.limit !== undefined ? searchOptions.limit : 8);
    if (!keyword || max === 0) return [];

    const collected = [];
    const seen = new Set();
    const pages = Math.min(MAX_SEARCH_PAGES, Math.ceil(max / PAGE_SIZE));
    for (let page = 1; page <= pages && collected.length < max; page += 1) {
      let cards;
      try {
        cards = await fetchSearchPage(keyword, page);
      } catch (error) {
        if (page === 1) throw error;
        break;
      }
      for (const card of cards) {
        if (seen.has(card.externalId)) continue;
        seen.add(card.externalId);
        collected.push(card);
      }
      if (cards.length < PAGE_SIZE) break;
    }

    return rankWorks(collected, keyword).slice(0, max);
  }

  return { info, supportsUrl, search, fetchDetail };
}
