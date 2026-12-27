// STR8 BOYS 官方配信站（str8boys2023.com）适配器。
// 年龄确认使用 Cookie AGEAUTH=1；搜索 /Store/list.php?keywords=...；
// 详情 /Store/detail.php?did=...，公开字段含品番、系列、分类、厂牌、公开日、时长、简介、封面与剧照。

export const info = Object.freeze({
  id: "str8boys",
  name: "STR8 BOYS",
  homepage: "https://str8boys2023.com/",
  description:
    "STR8 BOYS（ストレートボーイズ）官方配信站：公开视频搜索与详情，读取品番、系列、分类、厂牌、公开日、时长、简介、封面与剧照。",
  mode: "按需查询",
  kind: "official",
  hosts: Object.freeze(["str8boys2023.com"]),
  imageHosts: Object.freeze(["d13f29uuqlgz89.cloudfront.net"]),
  codePrefixes: Object.freeze(["SBM", "SBN", "SBI", "SBK", "SBC", "SBA", "SBT", "STR8BOYS"]),
  titleKeywords: Object.freeze(["STR8 BOYS", "STR8BOYS", "ストレートボーイズ", "STR8"]),
});

const DEFAULT_BASE_URL = "https://str8boys2023.com/";
const DEFAULT_DELAY_MS = 700;
const DEFAULT_TIMEOUT_MS = 30000;
const DEFAULT_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const ALLOWED_HOSTS = new Set(info.hosts);
const MAX_DETAIL_FETCH = 6;

const NAMED_ENTITIES = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  hellip: "…",
  mdash: "—",
  ndash: "–",
  ldquo: "“",
  rdquo: "”",
  lsquo: "‘",
  rsquo: "’",
};

function decodeEntities(value) {
  return String(value ?? "").replace(/&(?:#(\d+)|#[xX]([0-9a-fA-F]+)|([a-zA-Z][a-zA-Z0-9]+));/g, (whole, dec, hex, name) => {
    if (dec !== undefined || hex !== undefined) {
      const cp = Number.parseInt(dec !== undefined ? dec : hex, dec !== undefined ? 10 : 16);
      if (!Number.isInteger(cp) || cp < 0 || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) return whole;
      try {
        return String.fromCodePoint(cp);
      } catch {
        return whole;
      }
    }
    return NAMED_ENTITIES[name] ?? whole;
  });
}

function textOf(fragment) {
  return decodeEntities(
    String(fragment ?? "")
      .replace(/<!--[\s\S]*?-->/g, " ")
      .replace(/<(script|style|noscript)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, " ")
      .replace(/<br\s*\/?>/gi, " ")
      .replace(/<[^>]*>/g, " "),
  )
    .replace(/\u00a0/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeBaseUrl(value) {
  const url = new URL(value === undefined || value === null || value === "" ? DEFAULT_BASE_URL : String(value));
  if (!["http:", "https:"].includes(url.protocol) || !ALLOWED_HOSTS.has(url.hostname.toLowerCase())) {
    throw new Error("STR8 BOYS 仅支持 str8boys2023.com");
  }
  url.pathname = "/";
  url.search = "";
  url.hash = "";
  return url.href;
}

function normalizeCode(value) {
  return String(value ?? "").trim().toUpperCase();
}

export function supportsUrl(url) {
  try {
    const parsed = url instanceof URL ? url : new URL(String(url));
    if (!["http:", "https:"].includes(parsed.protocol) || !ALLOWED_HOSTS.has(parsed.hostname.toLowerCase())) return false;
    return /^\/Store\/detail\.php$/i.test(parsed.pathname) && Boolean(parsed.searchParams.get("did"));
  } catch {
    return false;
  }
}

function searchUrl(keyword, baseUrl) {
  const url = new URL("/Store/list.php", baseUrl);
  url.searchParams.set("keywords", String(keyword));
  return url.href;
}

function detailUrl(did, baseUrl) {
  return new URL(`/Store/detail.php?did=${encodeURIComponent(String(did))}`, baseUrl).href;
}

function parseSearchCards(html, baseUrl) {
  const cards = [];
  const seen = new Set();
  const blocks = String(html ?? "").split(/<li[^>]*class=["'][^"']*\bthumbox\b[^"']*["'][^>]*>/i).slice(1);
  for (const block of blocks) {
    const did = /detail\.php\?[^"']*\bdid=(\d+)/i.exec(block)?.[1];
    if (!did || seen.has(did)) continue;
    const titleBlock = /<div[^>]*class=["'][^"']*\bid-title\b[^"']*["'][^>]*>[\s\S]*?<a[^>]*>([\s\S]*?)<\/a>/i.exec(block);
    const title = textOf(titleBlock?.[1] || "");
    if (!title) continue;
    const coverMatch = /<img[^>]+src=["']([^"']*\/images\/[^"']+\/0s?\.jpg[^"']*)["']/i.exec(block);
    const codeMatch = /\/images\/([A-Za-z0-9_-]+)\/0s?\.jpg/i.exec(coverMatch?.[1] || block);
    let coverUrl = "";
    if (coverMatch) {
      try {
        coverUrl = new URL(decodeEntities(coverMatch[1]), baseUrl).href;
      } catch {}
    }
    seen.add(did);
    cards.push({
      did,
      title,
      code: normalizeCode(codeMatch?.[1] || ""),
      url: detailUrl(did, baseUrl),
      coverUrl,
    });
  }
  return cards;
}

function fieldHtml(html, label) {
  const re = new RegExp(`<dt[^>]*>\\s*${label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*</dt>\\s*<dd[^>]*>([\\s\\S]*?)</dd>`, "i");
  return re.exec(String(html ?? ""))?.[1] || "";
}

function linkTexts(fragment) {
  const values = [];
  for (const match of String(fragment ?? "").matchAll(/<a[^>]*>([\s\S]*?)<\/a>/gi)) {
    const value = textOf(match[1]);
    if (value && !values.includes(value)) values.push(value);
  }
  return values;
}

function parseDate(value) {
  const text = String(value ?? "");
  const slash = /(\d{4})\/(\d{1,2})\/(\d{1,2})/.exec(text);
  if (slash) return `${slash[1]}-${String(slash[2]).padStart(2, "0")}-${String(slash[3]).padStart(2, "0")}`;
  const jp = /(\d{4})年(\d{1,2})月(\d{1,2})日/.exec(text);
  if (jp) return `${jp[1]}-${String(jp[2]).padStart(2, "0")}-${String(jp[3]).padStart(2, "0")}`;
  return "";
}

export function parseDetail(html, pageUrl = "") {
  const code = normalizeCode(textOf(fieldHtml(html, "品番")));
  const title = textOf(/<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(String(html ?? ""))?.[1] || "");
  const label = textOf(fieldHtml(html, "レーベル")) || "STR8 BOYS";
  const series = textOf(fieldHtml(html, "SERIES"));
  const tags = [...new Set([
    ...linkTexts(fieldHtml(html, "PLAY LIST")),
    ...linkTexts(fieldHtml(html, "MODEL TYPE")),
  ])];
  const releaseDate = parseDate(textOf(fieldHtml(html, "公開日")));
  const runtimeMatch = /(\d+)\s*分/.exec(textOf(fieldHtml(html, "TIME")));
  const descriptionMatch = /<div[^>]*class=["'][^"']*\bid-title\b[^"']*["'][^>]*>\s*説明文\s*<\/div>[\s\S]*?<p>([\s\S]*?)<\/p>/i.exec(
    String(html ?? ""),
  );
  const plot = textOf(descriptionMatch?.[1] || "");
  const coverMatch = /<img[^>]+src=["'](https:\/\/d13f29uuqlgz89\.cloudfront\.net\/images\/[^"']+\/0s\.jpg[^"']*)["']/i.exec(
    String(html ?? ""),
  );
  const samplePattern = code
    ? new RegExp(
        `<img[^>]+src=["'](https://d13f29uuqlgz89\\.cloudfront\\.net/images/${code.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/\\d+s\\.jpg[^"']*)["']`,
        "gi",
      )
    : null;
  const sampleImages = [...new Set(
    (samplePattern ? [...String(html ?? "").matchAll(samplePattern)] : [])
      .map((match) => match[1])
      .filter((url) => !/\/0s\.jpg/i.test(url)),
  )];
  const coverUrl = coverMatch?.[1] || (code ? `https://d13f29uuqlgz89.cloudfront.net/images/${encodeURIComponent(code)}/0s.jpg` : "");
  return {
    source: info.id,
    sourceName: info.name,
    externalId: code || pageUrl,
    sourceUrl: pageUrl,
    code,
    title: title || code || pageUrl,
    originalTitle: title || code || pageUrl,
    plot,
    releaseDate: releaseDate || null,
    runtime: runtimeMatch ? Number(runtimeMatch[1]) : null,
    studio: label,
    label,
    series,
    director: "",
    rating: null,
    coverUrl,
    fanartUrl: "",
    sampleImages,
    actors: [],
    tags,
    raw: {
      productCode: code,
      detailUrl: pageUrl,
      ...(series ? { series } : {}),
      ...(label ? { label } : {}),
    },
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
  if (!Number.isFinite(delayMs) || delayMs < 0) throw new RangeError("STR8 BOYS 的 delayMs 必须是非负数字");
  const timeoutMs = opts.timeoutMs === undefined ? DEFAULT_TIMEOUT_MS : Number(opts.timeoutMs);
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) throw new RangeError("STR8 BOYS 的 timeoutMs 必须是正数");
  const fetchImpl = opts.fetchImpl === undefined ? globalThis.fetch : opts.fetchImpl;
  if (typeof fetchImpl !== "function") throw new TypeError("STR8 BOYS 需要可用的 fetchImpl");
  const userAgent = opts.userAgent === undefined || opts.userAgent === null ? DEFAULT_USER_AGENT : String(opts.userAgent);
  const cookie = opts.cookie === undefined || opts.cookie === null ? "AGEAUTH=1" : String(opts.cookie);
  const cache =
    opts.cache && typeof opts.cache.get === "function" && typeof opts.cache.set === "function" ? opts.cache : new Map();
  let queue = Promise.resolve();
  let lastFinishedAt = null;
  const cacheKey = (kind, id) => `str8boys:${baseUrl}:${kind}:${id}`;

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
            ...(cookie ? { Cookie: cookie } : {}),
          },
          redirect: "follow",
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (!response || typeof response.text !== "function") throw new Error("STR8 BOYS 请求失败：响应无效");
        if (response.ok === false || (typeof response.status === "number" && (response.status < 200 || response.status >= 300))) {
          const error = new Error(`STR8 BOYS 请求失败：HTTP ${response.status}${response.statusText ? ` ${response.statusText}` : ""}`);
          error.status = response.status;
          throw error;
        }
        return { text: await response.text(), finalUrl: response.url || url };
      } finally {
        lastFinishedAt = performance.now();
      }
    });
    queue = run.then(() => undefined, () => undefined);
    return run;
  }

  async function fetchDetail(ref) {
    let url = "";
    if (ref instanceof URL) url = ref.href;
    else if (typeof ref === "string" && /^https?:\/\//i.test(ref)) url = ref;
    else {
      const code = normalizeCode(typeof ref === "object" && ref ? ref.code || ref.productCode || "" : ref || "");
      if (!code) throw new Error("无效的 STR8 BOYS 作品引用");
      const found = await search(code, { limit: 1 });
      if (found[0]) return found[0];
      throw new Error(`STR8 BOYS 未找到作品：${code}`);
    }
    if (!supportsUrl(url)) throw new Error("仅支持 str8boys2023.com 的 /Store/detail.php?did=... 作品页");
    const did = /[?&]did=(\d+)/i.exec(url)?.[1] || url;
    const key = cacheKey("detail", did);
    const cached = cache.get(key);
    if (cached) return { ...cached };
    const { text, finalUrl } = await request(url);
    const work = parseDetail(text, finalUrl || url);
    cache.set(key, work);
    return { ...work };
  }

  async function search(query, searchOptions = {}) {
    const keyword = String(query ?? "").trim();
    const max = normalizeLimit(searchOptions.limit);
    if (!keyword || max === 0) return [];
    const key = cacheKey("search", keyword);
    const cached = cache.get(key);
    if (Array.isArray(cached)) return cached.map((item) => ({ ...item }));
    const { text } = await request(searchUrl(keyword, baseUrl));
    const cards = parseSearchCards(text, baseUrl);
    const works = [];
    for (const card of cards.slice(0, Math.min(max, MAX_DETAIL_FETCH))) {
      try {
        works.push(await fetchDetail(card.url));
      } catch {
        works.push({
          source: info.id,
          sourceName: info.name,
          externalId: card.code || `str8boys:${card.did}`,
          sourceUrl: card.url,
          code: card.code,
          title: card.title,
          originalTitle: card.title,
          plot: "",
          releaseDate: null,
          runtime: null,
          studio: "STR8 BOYS",
          label: "STR8 BOYS",
          series: "",
          director: "",
          rating: null,
          coverUrl: card.coverUrl,
          fanartUrl: "",
          sampleImages: [],
          actors: [],
          tags: [],
          raw: { did: card.did, detailUrl: card.url, detailFailed: true },
        });
      }
    }
    cache.set(key, works);
    return works.slice(0, max);
  }

  return { info, supportsUrl, search, fetchDetail };
}
