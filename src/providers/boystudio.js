// BOYSTUDIO（boy-studio.com）官方配信站适配器。
// 公开搜索：GET /videos/?q=<标题 / 系列 / 标签 / 模特>；
// 详情：GET /videos/<数字ID>/；公开字段含品番、厂牌、系列、分类、模特、配信日、时长、简介、剧照。
// 注意：站内搜索不按品番匹配，因此按番号搜索只用于路由；查不到时依赖标题回退或 URL 导入。

export const info = Object.freeze({
  id: "boy_studio",
  name: "BOY STUDIO",
  homepage: "https://boy-studio.com/",
  description: "BOYSTUDIO（ボーイスタジオ）官方配信站：公开视频详情、品番、厂牌、系列、分类、模特、配信日、时长、封面与剧照。",
  mode: "按需查询",
  kind: "official",
  hosts: Object.freeze(["boy-studio.com", "www.boy-studio.com"]),
  imageHosts: Object.freeze(["cdn.boy-studio.tokyo"]),
  codePrefixes: Object.freeze(["BOY", "BYB"]),
  titleKeywords: Object.freeze(["BOYSTUDIO", "BOY STUDIO", "ボーイスタジオ", "BOY"]),
});

const DEFAULT_BASE_URL = "https://boy-studio.com/";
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
  yen: "¥",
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
    throw new Error("BOY STUDIO 仅支持 boy-studio.com");
  }
  url.pathname = "/";
  url.search = "";
  url.hash = "";
  return url.href;
}

export function supportsUrl(url) {
  try {
    const parsed = url instanceof URL ? url : new URL(String(url));
    if (!["http:", "https:"].includes(parsed.protocol) || !ALLOWED_HOSTS.has(parsed.hostname.toLowerCase())) return false;
    return /^\/videos\/\d+\/?$/i.test(parsed.pathname);
  } catch {
    return false;
  }
}

function searchUrl(keyword, baseUrl, labelFilter = "") {
  const url = new URL("/videos/", baseUrl);
  url.searchParams.set("q", String(keyword));
  if (labelFilter) url.searchParams.set("label", String(labelFilter));
  return url.href;
}

function detailUrl(id, baseUrl) {
  return new URL(`/videos/${id}/`, baseUrl).href;
}

export function extractSearchCards(html, baseUrl = DEFAULT_BASE_URL) {
  const anchors = new Map();
  const cover = new Map();
  const re = /<a\s+href="\/videos\/(\d+)\/"[^>]*>([\s\S]*?)<\/a>/gi;
  let match;
  while ((match = re.exec(String(html ?? "")))) {
    const id = match[1];
    const inner = match[2];
    const img = /<img[^>]+src="([^"]+)"/i.exec(inner);
    if (img) {
      try {
        cover.set(id, new URL(img[1], baseUrl).href);
      } catch {
        // 忽略无效图片地址。
      }
      continue;
    }
    const title = textOf(inner);
    if (title && !anchors.has(id)) anchors.set(id, title);
  }
  const cards = [];
  for (const [id, title] of anchors) {
    cards.push({ id, title, url: detailUrl(id, baseUrl), coverUrl: cover.get(id) || "" });
  }
  return cards;
}

function metaContent(html, property) {
  const re = new RegExp(`<meta[^>]+(?:property|name)=["']${property.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}["'][^>]*content=["']([^"']*)["']`, "i");
  return decodeEntities(re.exec(String(html ?? ""))?.[1] || "").trim();
}

function fieldHtml(html, label) {
  const re = new RegExp(`<th[^>]*>\\s*${label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*</th>\\s*<td[^>]*>([\\s\\S]*?)</td>`, "i");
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

function parseJapaneseDate(value) {
  const text = String(value ?? "");
  const full = /(\d{4})年(\d{1,2})月(\d{1,2})日/.exec(text);
  if (full) return `${full[1]}-${String(full[2]).padStart(2, "0")}-${String(full[3]).padStart(2, "0")}`;
  const month = /(\d{4})年(\d{1,2})月/.exec(text);
  if (month) return `${month[1]}-${String(month[2]).padStart(2, "0")}`;
  return "";
}

function parsePoster(html) {
  const match = /poster=([^&\s"']+)/i.exec(String(html ?? ""));
  if (match) {
    try {
      return decodeURIComponent(match[1].replace(/&amp;/g, "&"));
    } catch {
      return match[1];
    }
  }
  return "";
}

export function parseDetail(html, pageUrl = "") {
  const id = /\/videos\/(\d+)\/?/i.exec(String(pageUrl))?.[1] || "";
  const rawTitle = textOf(
    /<h2[^>]*class=["'][^"']*item__title[^"']*["'][^>]*>([\s\S]*?)<\/h2>/i.exec(String(html ?? ""))?.[1] ||
      metaContent(html, "og:title"),
  ) || metaContent(html, "og:title");
  const title = rawTitle.replace(/\s*[|｜]\s*BOYSTUDIO.*$/i, "").trim();
  const code = textOf(fieldHtml(html, "品番"));
  const label = textOf(fieldHtml(html, "レーベル")) || "BOYSTUDIO";
  const series = textOf(fieldHtml(html, "シリーズ"));
  const modelHtml = fieldHtml(html, "出演モデル");
  const models = linkTexts(modelHtml);
  if (!models.length) {
    const text = textOf(modelHtml);
    if (text) models.push(...text.split(/[、,，/／]/).map((name) => name.trim()).filter(Boolean));
  }
  const tags = linkTexts(fieldHtml(html, "ジャンル"));
  const releaseDate = parseJapaneseDate(textOf(fieldHtml(html, "配信開始日")));
  const runtimeMatch = /(\d+)\s*分/.exec(textOf(fieldHtml(html, "収録時間")));
  const description =
    textOf(
      /<details>\s*<summary>\s*商品説明を読む\s*<\/summary>\s*<div>([\s\S]*?)<\/div>\s*<\/details>/i.exec(String(html ?? ""))?.[1],
    ) || "";
  const sampleImages = [...new Set(
    [...String(html ?? "").matchAll(/<img[^>]+src="(https:\/\/cdn\.boy-studio\.tokyo\/img-video\/image_sample_[^"]+)"/gi)]
      .map((match) => match[1]),
  )];
  const coverUrl = parsePoster(html) || sampleImages[0] || "";
  const externalCode = code || (id ? `boystudio:${id}` : "");
  return {
    source: info.id,
    sourceName: info.name,
    externalId: externalCode,
    sourceUrl: pageUrl,
    code,
    title: title || code || pageUrl,
    originalTitle: title || code || pageUrl,
    plot: description,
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
    actors: models.map((name) => ({ name })),
    tags,
    raw: {
      detailId: id || null,
      detailUrl: pageUrl,
      ...(code ? { productCode: code } : {}),
      ...(label ? { label } : {}),
      ...(series ? { series } : {}),
    },
  };
}

function normalizeLimit(value) {
  if (value === undefined) return 8;
  const number = Number(value);
  if (Number.isNaN(number) || number <= 0) return 0;
  return Number.isFinite(number) ? Math.floor(number) : Number.MAX_SAFE_INTEGER;
}

function searchKeywordVariants(keyword) {
  const raw = String(keyword ?? "").trim();
  const variants = [raw];
  const punctuationFree = raw
    .replace(/[!！?？。、,，:：;；"“”'‘’()（）\[\]【】]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (punctuationFree && !variants.includes(punctuationFree)) variants.push(punctuationFree);
  const firstToken = punctuationFree.split(/\s+/)[0];
  if (firstToken && firstToken.length >= 2 && !variants.includes(firstToken)) variants.push(firstToken);
  return variants;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function createProvider(options = {}) {
  const opts = options && typeof options === "object" ? options : {};
  const baseUrl = normalizeBaseUrl(opts.baseUrl);
  const delayMs = opts.delayMs === undefined ? DEFAULT_DELAY_MS : Number(opts.delayMs);
  if (!Number.isFinite(delayMs) || delayMs < 0) throw new RangeError("BOY STUDIO 的 delayMs 必须是非负数字");
  const timeoutMs = opts.timeoutMs === undefined ? DEFAULT_TIMEOUT_MS : Number(opts.timeoutMs);
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) throw new RangeError("BOY STUDIO 的 timeoutMs 必须是正数");
  const fetchImpl = opts.fetchImpl === undefined ? globalThis.fetch : opts.fetchImpl;
  if (typeof fetchImpl !== "function") throw new TypeError("BOY STUDIO 需要可用的 fetchImpl");
  const userAgent = opts.userAgent === undefined || opts.userAgent === null ? DEFAULT_USER_AGENT : String(opts.userAgent);
  const labelFilter = opts.searchLabel === undefined || opts.searchLabel === null ? "" : String(opts.searchLabel);
  const cache =
    opts.cache && typeof opts.cache.get === "function" && typeof opts.cache.set === "function" ? opts.cache : new Map();
  let queue = Promise.resolve();
  let lastFinishedAt = null;
  const cacheKey = (kind, id) => `boy_studio:${baseUrl}:${kind}:${id}`;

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
        if (!response || typeof response.text !== "function") throw new Error("BOY STUDIO 请求失败：响应无效");
        if (response.ok === false || (typeof response.status === "number" && (response.status < 200 || response.status >= 300))) {
          const error = new Error(`BOY STUDIO 请求失败：HTTP ${response.status}${response.statusText ? ` ${response.statusText}` : ""}`);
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
      const code = String(typeof ref === "object" && ref ? ref.code || ref.productCode || "" : ref || "").trim();
      if (!code) throw new Error("无效的 BOY STUDIO 作品引用");
      const found = await search(code, { limit: 1 });
      if (found[0]) return found[0];
      throw new Error(`BOY STUDIO 未找到作品：${code}`);
    }
    if (!supportsUrl(url)) throw new Error("仅支持 boy-studio.com 的 /videos/<id>/ 作品页");
    const id = /\/videos\/(\d+)\/?/i.exec(url)?.[1] || url;
    const key = cacheKey("detail", id);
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
    let cards = [];
    for (const variant of searchKeywordVariants(keyword)) {
      const { text } = await request(searchUrl(variant, baseUrl, labelFilter));
      cards = extractSearchCards(text, baseUrl);
      if (cards.length) break;
    }
    const works = [];
    for (const card of cards.slice(0, Math.min(max, MAX_DETAIL_FETCH))) {
      try {
        works.push(await fetchDetail(card.url));
      } catch {
        works.push({
          source: info.id,
          sourceName: info.name,
          externalId: `boystudio:${card.id}`,
          sourceUrl: card.url,
          code: "",
          title: card.title,
          originalTitle: card.title,
          plot: "",
          releaseDate: null,
          runtime: null,
          studio: "",
          label: "",
          series: "",
          director: "",
          rating: null,
          coverUrl: card.coverUrl,
          fanartUrl: "",
          sampleImages: [],
          actors: [],
          tags: [],
          raw: { detailId: card.id, detailUrl: card.url, detailFailed: true },
        });
      }
    }
    cache.set(key, works);
    return works.slice(0, max);
  }

  return { info, supportsUrl, search, fetchDetail };
}
