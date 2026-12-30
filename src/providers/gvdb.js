// GVDB（md.gvdb.org）公共演员/作品资料库 provider。
//
// 站点是 WordPress：`?s=<关键词>` 返回演员卡（摘要含 `Name:` 与 `Works:`），
// 每个演员卡对应 `/数字/` 演员页，作品列表按厂牌分组列出 `[番号][番号] 标题 (YYYY.MM)`。
// 本站没有独立作品详情页，因此按查询番号聚合各演员卡中的同一作品；不把演员头像当封面。

import {
  cleanCode,
  codeMatchKeys,
  codeQueryVariants,
  isCodeLike,
  workCodeKeys,
} from "../codes.js";

export const info = Object.freeze({
  id: "gvdb",
  name: "GVDB",
  homepage: "https://md.gvdb.org/",
  description: "GVDB 公共演员/作品资料库：按番号或演员名查询，聚合演员卡中的出演番号、标题、发行年月与厂牌标签。",
  mode: "按需查询",
  kind: "database",
  hosts: Object.freeze(["md.gvdb.org", "gvdb.org"]),
  codePrefixes: Object.freeze(["COCODV", "COAT", "KG", "KPAN", "PDR", "KOC", "KDG", "KUCT", "ORCO", "COPGDV", "FC", "ACD", "ACST", "ACSM", "OCON"]),
  titleKeywords: Object.freeze([]),
  // GVDB 全文检索按带连字符的写法建索引（ACM-022 能查到，ACM022 查不到）；
  // 连字符兜底对所有来源统一生效（见 service._searchProvider）。
});

export class GvdbError extends Error {
  constructor(message, { status = null, url = "", cause } = {}) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = "GvdbError";
    this.status = status;
    this.url = url;
  }
}

const DEFAULT_BASE_URL = "https://md.gvdb.org/";
const DEFAULT_DELAY_MS = 900;
const DEFAULT_TIMEOUT_MS = 30000;
const DEFAULT_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const SUPPORTED_HOSTS = new Set(info.hosts.map((host) => host.toLowerCase()));
const MAX_RESULTS = 20;
const MAX_ACTOR_CARDS = 6;
const MAX_TITLE_ACTOR_CARDS = 20;
const MAX_SEARCH_PAGES = 5;
const MAX_CODE_VARIANTS = 6;
const SUMMARY_LOOKAHEAD = 500;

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
  rsquo: "’",
  lsquo: "‘",
  ldquo: "“",
  rdquo: "”",
};

function decodeEntities(value) {
  return String(value ?? "").replace(/&(?:#(\d+)|#[xX]([0-9a-fA-F]+)|([a-zA-Z][a-zA-Z0-9]+));/g, (whole, dec, hex, name) => {
    if (dec !== undefined) {
      const cp = Number.parseInt(dec, 10);
      if (Number.isInteger(cp) && cp >= 0 && cp <= 0x10ffff && !(cp >= 0xd800 && cp <= 0xdfff)) {
        try {
          return String.fromCodePoint(cp);
        } catch {
          return whole;
        }
      }
      return whole;
    }
    if (hex !== undefined) {
      const cp = Number.parseInt(hex, 16);
      if (Number.isInteger(cp) && cp >= 0 && cp <= 0x10ffff && !(cp >= 0xd800 && cp <= 0xdfff)) {
        try {
          return String.fromCodePoint(cp);
        } catch {
          return whole;
        }
      }
      return whole;
    }
    const named = NAMED_ENTITIES[name];
    return named === undefined ? whole : named;
  });
}

/** HTML 片段 → 单行纯文本（解码实体、合并空白）。 */
function textOf(fragment) {
  const raw = String(fragment ?? "")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|noscript|template)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, " ")
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<\/(?:p|div|li|ul|ol|h[1-6]|tr|td|th|blockquote)\s*>/gi, " ")
    .replace(/<[^>]*>/g, " ");
  return decodeEntities(raw).replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();
}

/** 从 openIndex（指向 `<tag`）找到同名标签的闭合位置，正确处理嵌套。 */
function findBalancedBlock(html, openIndex, tag) {
  const openEnd = html.indexOf(">", openIndex);
  if (openEnd < 0) return null;
  const re = new RegExp(`<(/?)${tag}\\b[^>]*>`, "gi");
  re.lastIndex = openEnd + 1;
  let depth = 1;
  let match;
  while ((match = re.exec(html)) !== null) {
    if (match[1]) {
      depth -= 1;
      if (depth === 0) {
        return { innerStart: openEnd + 1, innerEnd: match.index, end: match.index + match[0].length };
      }
    } else {
      depth += 1;
    }
  }
  return null;
}

function extractEntryContent(html) {
  const start = /<div\b[^>]*\bclass\s*=\s*["'][^"']*\bentry-content\b[^"']*["'][^>]*>/i.exec(html);
  if (!start) return "";
  const block = findBalancedBlock(html, start.index, "div");
  if (!block) return "";
  return html.slice(block.innerStart, block.innerEnd);
}

/** 扫描 entry-content 的顶层 <p>/<ul> 块，跳过已消费块内部的内容。 */
function topLevelBlocks(inner) {
  const blocks = [];
  const re = /<(p|ul)\b[^>]*>/gi;
  let index = 0;
  while (index < inner.length) {
    re.lastIndex = index;
    const match = re.exec(inner);
    if (!match) break;
    const tag = match[1].toLowerCase();
    const block = findBalancedBlock(inner, match.index, tag);
    if (!block) {
      index = match.index + match[0].length;
      continue;
    }
    blocks.push({ tag, inner: inner.slice(block.innerStart, block.innerEnd) });
    index = block.end;
  }
  return blocks;
}

/** 顶层 <ul> 的直接 <li>（嵌套的 <li> 属于场次，由调用方剥离）。 */
function topLevelListItems(ulInner) {
  const items = [];
  const re = /<li\b[^>]*>/gi;
  let match;
  while ((match = re.exec(ulInner)) !== null) {
    const block = findBalancedBlock(ulInner, match.index, "li");
    if (!block) continue;
    items.push(ulInner.slice(block.innerStart, block.innerEnd));
    re.lastIndex = block.end;
  }
  return items;
}

function stripNestedLists(fragment) {
  let out = "";
  let index = 0;
  for (;;) {
    const match = /<ul\b[^>]*>/i.exec(fragment.slice(index));
    if (!match) break;
    const start = index + match.index;
    const block = findBalancedBlock(fragment, start, "ul");
    if (!block) break;
    out += fragment.slice(index, start);
    index = block.end;
  }
  return out + fragment.slice(index);
}

/**
 * 括号标记：`[ COCODV546 ]` 这种带内部空白的视为厂牌/分组标题；
 * `[COCODV546]` 这种无空白且符合番号格式的视为番号。
 */
function bracketTokens(text) {
  const source = String(text ?? "");
  const tokens = [];
  for (const match of source.matchAll(/\[([^\[\]]+)\]/g)) {
    const content = match[1];
    const trimmed = content.trim();
    tokens.push({
      content,
      trimmed,
      start: match.index,
      end: match.index + match[0].length,
      headerLike: trimmed !== "" && content !== trimmed,
    });
  }
  return tokens;
}

function normalizeHeaders(tokens) {
  const out = [];
  for (const raw of tokens || []) {
    const value = String(raw ?? "").replace(/\s+/g, " ").trim();
    if (value && !out.includes(value)) out.push(value);
  }
  return out;
}

function leadingHeaderTokens(text) {
  const match = /^\s*((?:\[[^\]]+\]\s*)+)/.exec(String(text ?? ""));
  if (!match) return [];
  return normalizeHeaders(bracketTokens(match[1]).filter((token) => token.headerLike).map((token) => token.content));
}

function trailingHeaderTokensAfterWorks(text) {
  const source = String(text ?? "");
  const index = source.toLowerCase().lastIndexOf("works:");
  if (index < 0) return [];
  const tail = source.slice(index + "works:".length);
  return normalizeHeaders(bracketTokens(tail).filter((token) => token.headerLike).map((token) => token.content));
}

function headerTokensBefore(tokens, runStartIndex) {
  let found = -1;
  for (let i = runStartIndex - 1; i >= 0; i -= 1) {
    if (tokens[i].headerLike) {
      found = i;
      break;
    }
  }
  if (found < 0) return [];
  let left = found;
  let right = found;
  while (left - 1 >= 0 && tokens[left - 1].headerLike && tokens[left].start - tokens[left - 1].end <= 1) left -= 1;
  while (right + 1 < tokens.length && tokens[right + 1].headerLike && tokens[right + 1].start - tokens[right].end <= 1) {
    right += 1;
  }
  return normalizeHeaders(tokens.slice(left, right + 1).map((token) => token.content));
}

function extractActorName(text) {
  const match = /Name\s*:\s*([\s\S]*?)\s*(?:Age\s*:|Height\s*:|Weight\s*:|P-Size\s*:|Works\s*:)/i.exec(String(text ?? ""));
  return match ? match[1].replace(/\s+/g, " ").trim() : "";
}

/** 解析 `[番号][番号] 标题 (YYYY.MM)` 形式的单条作品文本。 */
function parseWorkText(rawText, headerTokens) {
  let rest = String(rawText ?? "").replace(/\s+/g, " ").trim();
  const codes = [];
  for (;;) {
    const match = /^\[([^\[\]]+)\]\s*/.exec(rest);
    if (!match) break;
    const token = match[1].trim();
    if (!isCodeLike(token)) break;
    const code = cleanCode(token);
    if (code && !codes.includes(code)) codes.push(code);
    rest = rest.slice(match[0].length);
  }
  if (!codes.length) return null;

  let releaseMonth = "";
  const dateMatch = /\s*[（(]\s*(\d{4})\s*[.\-/]\s*(\d{1,2})\s*[）)]\s*$/.exec(rest);
  if (dateMatch) {
    const month = Number(dateMatch[2]);
    if (month >= 1 && month <= 12) {
      releaseMonth = `${dateMatch[1]}-${String(month).padStart(2, "0")}`;
      rest = rest.slice(0, dateMatch.index);
    }
  }
  const title = rest.replace(/\s+/g, " ").trim();
  if (!title) return null;
  return { codes, title, releaseMonth, headerTokens: normalizeHeaders(headerTokens) };
}

/** 解析演员页（/数字/）：Name、Works 分组与全部作品。 */
export function parseActorPage(html, { actorId = "", pageUrl = "" } = {}) {
  const content = extractEntryContent(html);
  let actorName = "";
  let currentHeaders = [];
  const works = [];

  for (const block of topLevelBlocks(content)) {
    if (block.tag === "p") {
      const text = textOf(block.inner);
      if (/(?:^|\s)Name\s*:/i.test(text) && /Works\s*:/i.test(text)) {
        actorName = extractActorName(text);
        currentHeaders = trailingHeaderTokensAfterWorks(text);
      } else if (/^\s*\[/.test(text)) {
        const headers = leadingHeaderTokens(text);
        if (headers.length) currentHeaders = headers;
      }
    } else if (block.tag === "ul") {
      for (const li of topLevelListItems(block.inner)) {
        const text = textOf(stripNestedLists(li));
        const entry = parseWorkText(text, currentHeaders);
        if (!entry) continue;
        works.push({
          ...entry,
          actorName,
          actorId,
          actorUrl: pageUrl,
        });
      }
    }
  }
  return { actorId, actorUrl: pageUrl, name: actorName, works };
}

/** 解析 WordPress 搜索页中的演员卡（只保留含 Name/Works 的演员帖，忽略 Top10 等文章）。 */
function parseSearchCards(html, baseHref) {
  const cards = [];
  const articleRe = /<article\b[^>]*\bid\s*=\s*["']post-(\d+)["'][^>]*>([\s\S]*?)<\/article>/gi;
  for (const match of String(html ?? "").matchAll(articleRe)) {
    const id = match[1];
    const inner = match[2];
    const summaryMatch = /<div\b[^>]*\bclass\s*=\s*["'][^"']*\bsearch-entry-summary\b[^"']*["'][^>]*>([\s\S]*?)<\/div>/i.exec(inner);
    if (!summaryMatch) continue;
    const summaryText = textOf(summaryMatch[1]);
    if (!/(?:^|\s)Name\s*:/i.test(summaryText) || !/Works\s*:/i.test(summaryText)) continue;
    const name = extractActorName(summaryText);
    if (!name) continue;
    const avatarMatch = /<img\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/i.exec(inner);
    let avatarUrl = "";
    if (avatarMatch) {
      try {
        avatarUrl = new URL(avatarMatch[1], baseHref).href;
      } catch {
        avatarUrl = "";
      }
    }
    cards.push({
      id,
      name,
      summaryText,
      // 演员头像只作线索记录，绝不作为作品 coverUrl。
      avatarUrl,
      url: new URL(`${id}/`, baseHref).href,
    });
  }
  return cards;
}

/**
 * 在搜索卡片摘要中查找与查询番号匹配的作品条目。
 * 摘要可能被 WordPress 截断：找到番号但找不到完整 `(YYYY.MM)` 时返回 complete=false，
 * 调用方会转去抓演员页取完整作品列表。
 */
function findSummaryEntries(summaryText, queryKeys) {
  const tokens = bracketTokens(summaryText);
  const entries = [];
  let i = 0;
  while (i < tokens.length) {
    const token = tokens[i];
    const isCodeToken = !token.headerLike && isCodeLike(token.trimmed);
    if (!isCodeToken || !codeMatchKeys(token.trimmed).some((key) => queryKeys.has(key))) {
      i += 1;
      continue;
    }

    let left = i;
    let right = i;
    while (left - 1 >= 0) {
      const prev = tokens[left - 1];
      if (prev.headerLike || !isCodeLike(prev.trimmed) || tokens[left].start - prev.end > 1) break;
      left -= 1;
    }
    while (right + 1 < tokens.length) {
      const next = tokens[right + 1];
      if (next.headerLike || !isCodeLike(next.trimmed) || next.start - tokens[right].end > 1) break;
      right += 1;
    }

    const codes = [];
    for (let j = left; j <= right; j += 1) {
      const code = cleanCode(tokens[j].trimmed);
      if (code && !codes.includes(code)) codes.push(code);
    }

    const titleStart = tokens[right].end;
    const tail = summaryText.slice(titleStart, titleStart + SUMMARY_LOOKAHEAD);
    const dateMatch = /[（(]\s*(\d{4})\s*[.\-/]\s*(\d{1,2})\s*[）)]/.exec(tail);
    let complete = false;
    let title = "";
    let releaseMonth = "";
    if (dateMatch) {
      const before = tail.slice(0, dateMatch.index);
      const month = Number(dateMatch[2]);
      // 标题片段里出现下一个厂牌分组标题，说明当前作品缺日期、日期属于后面的作品。
      if (!bracketTokens(before).some((item) => item.headerLike) && month >= 1 && month <= 12) {
        releaseMonth = `${dateMatch[1]}-${String(month).padStart(2, "0")}`;
        title = before.replace(/\s+/g, " ").trim();
        complete = Boolean(title);
      }
    }
    entries.push({
      codes,
      title,
      releaseMonth,
      headerTokens: complete ? headerTokensBefore(tokens, left) : [],
      complete,
    });
    i = right + 1;
  }
  return entries;
}

function workCodes(entry) {
  return workCodeKeys({ code: entry.codes[0] || "", raw: { codes: entry.codes } }).keys;
}

function workMatchesKeys(codes, queryKeys) {
  const keys = workCodeKeys({ code: codes[0] || "", raw: { codes } }).keys;
  for (const key of keys) if (queryKeys.has(key)) return true;
  return false;
}

/** 按番号键合并不同演员卡中的同一作品，并合并演员、厂牌与发行年月。 */
function aggregateEntries(entries) {
  const groups = [];
  for (const entry of entries) {
    const keys = workCodes(entry);
    let group = groups.find((candidate) => [...keys].some((key) => candidate.keys.has(key)));
    if (!group) {
      group = {
        codes: [],
        keys: new Set(),
        title: "",
        releaseMonth: "",
        headers: [],
        actors: [],
        actorKeys: new Set(),
        order: groups.length,
      };
      groups.push(group);
    }
    for (const code of entry.codes) if (!group.codes.includes(code)) group.codes.push(code);
    for (const key of keys) group.keys.add(key);
    if (entry.title && entry.title.length > group.title.length) group.title = entry.title;
    if (!group.releaseMonth && entry.releaseMonth) group.releaseMonth = entry.releaseMonth;
    for (const header of entry.headerTokens || []) {
      if (!group.headers.includes(header)) group.headers.push(header);
    }
    if (entry.actorName) {
      const actorKey = `${entry.actorId || ""}|${entry.actorName}`;
      if (!group.actorKeys.has(actorKey)) {
        group.actorKeys.add(actorKey);
        group.actors.push({ name: entry.actorName, id: entry.actorId || "" });
      }
    }
  }
  return groups;
}

function normalizeName(value) {
  return String(value ?? "").normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
}

function compactName(value) {
  return normalizeName(value).replace(/[^\p{L}\p{N}]+/gu, "");
}

function nameTokens(value) {
  return normalizeName(value)
    .split(/[\s/|()[\]（）【】,，、;；:：._-]+/)
    .filter(Boolean);
}

function actorNameScore(name, query) {
  const q = normalizeName(query);
  const qCompact = compactName(q);
  const nCompact = compactName(name);
  if (!qCompact || !nCompact) return 0;
  if (qCompact === nCompact) return 1000;
  const qTokens = nameTokens(q);
  const nTokens = nameTokens(name);
  if (qTokens.length && qTokens.every((token) => nTokens.some((nt) => nt === token || (token.length >= 3 && nt.startsWith(token))))) {
    return 700;
  }
  if (/[^\x00-\x7f]/.test(q) && qCompact.length >= 2 && nCompact.includes(qCompact)) return 600;
  if (qCompact.length >= 3 && nCompact.startsWith(qCompact)) return 500;
  if (qCompact.length >= 4 && nCompact.includes(qCompact)) return 400;
  return 0;
}

function normalizeTitleText(value) {
  return String(value ?? "").normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
}

/**
 * 关键词是否为作品标题的一部分；多词查询要求每个词都出现在标题里。
 * GVDB 的 ?s= 搜索同时命中演员名与作品标题，非演员名查询要靠这个来筛选作品。
 */
function workTitleMatches(title, query) {
  const text = normalizeTitleText(title);
  const rawQuery = normalizeTitleText(query);
  if (!text || !rawQuery) return false;
  const compactQuery = rawQuery.replace(/\s+/g, "");
  if (compactQuery && text.replace(/\s+/g, "").includes(compactQuery)) return true;
  const tokens = rawQuery.split(" ").filter(Boolean);
  return tokens.length > 1 && tokens.every((token) => text.includes(token));
}

function codeRank(work, query) {
  const normalized = cleanCode(query);
  const codes = work.raw?.codes || [];
  if (work.code && work.code === normalized) return 3;
  if (codes.includes(normalized)) return 2;
  if (workMatchesKeys(codes.length ? codes : [work.code], new Set(codeMatchKeys(normalized)))) return 1;
  return 0;
}

function cloneWork(work) {
  return structuredClone(work);
}

function normalizeLimit(value) {
  if (value === undefined) return 8;
  const number = Number(value);
  if (Number.isNaN(number)) return 8;
  if (number <= 0) return 0;
  return Number.isFinite(number) ? Math.min(MAX_RESULTS, Math.floor(number)) : MAX_RESULTS;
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
  return SUPPORTED_HOSTS.has(parsed.hostname.toLowerCase());
}

export function createProvider(options = {}) {
  const opts = options && typeof options === "object" ? options : {};
  let base;
  try {
    base = new URL(opts.baseUrl || DEFAULT_BASE_URL);
  } catch (err) {
    throw new GvdbError(`GVDB baseUrl 无效：${err.message}`, { cause: err });
  }
  if (base.protocol !== "http:" && base.protocol !== "https:") {
    throw new GvdbError("GVDB baseUrl 仅支持 http(s)");
  }
  base.hash = "";
  const baseHref = base.href.endsWith("/") ? base.href : `${base.href}/`;

  const delayMs = opts.delayMs === undefined ? DEFAULT_DELAY_MS : Number(opts.delayMs);
  if (!Number.isFinite(delayMs) || delayMs < 0) throw new GvdbError("GVDB 的 delayMs 必须是非负数字");
  const timeoutMs = opts.timeoutMs === undefined ? DEFAULT_TIMEOUT_MS : Number(opts.timeoutMs);
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) throw new GvdbError("GVDB 的 timeoutMs 必须是正数");
  const fetchImpl = opts.fetchImpl === undefined ? globalThis.fetch : opts.fetchImpl;
  if (typeof fetchImpl !== "function") throw new GvdbError("当前环境没有可用的 fetchImpl");
  const userAgent = typeof opts.userAgent === "string" && opts.userAgent.trim() ? opts.userAgent.trim() : DEFAULT_USER_AGENT;
  const cache = opts.cache && typeof opts.cache.get === "function" && typeof opts.cache.set === "function" ? opts.cache : new Map();

  let queue = Promise.resolve();
  let lastFinishedAt = null;

  function enqueue(task) {
    const run = queue.then(task);
    queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  async function pacedFetch(url) {
    if (lastFinishedAt !== null) {
      const remaining = delayMs - (performance.now() - lastFinishedAt);
      if (remaining > 0) await sleep(remaining);
    }
    try {
      return await fetchImpl(url, {
        method: "GET",
        headers: {
          "User-Agent": userAgent,
          Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
          "Accept-Language": "ja,en;q=0.8",
        },
        redirect: "follow",
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      if (err instanceof GvdbError) throw err;
      throw new GvdbError(`GVDB 请求失败：${err && err.message ? err.message : String(err)}`, { url, cause: err });
    } finally {
      lastFinishedAt = performance.now();
    }
  }

  async function getHtml(url) {
    const res = await pacedFetch(url);
    if (!res || typeof res.text !== "function") throw new GvdbError("GVDB 请求失败：响应无效", { url });
    const status = typeof res.status === "number" ? res.status : 0;
    if (res.ok === false || (status && (status < 200 || status >= 300))) {
      throw new GvdbError(`GVDB 请求失败：HTTP ${status}${res.statusText ? ` ${res.statusText}` : ""}`, { status, url });
    }
    const text = await res.text();
    // Imunify360/Cloudflare 间歇性返回 200 的等待页或 403 JSON，不是正常的无结果页面。
    if (
      /少々お待ちください|Imunify360|bot-protection|Just a moment|Attention Required|cf-mitigated/i.test(text) &&
      !/Search Results Found|entry-content/i.test(text)
    ) {
      const error = new GvdbError("GVDB 暂时限流或启用了人机校验（Imunify360/Cloudflare），本来源已暂停，其他来源仍会继续检索", {
        status: status && status >= 400 ? status : 403,
        url,
      });
      error.code = "GVDB_BLOCKED";
      throw error;
    }
    return text;
  }

  function searchUrl(query) {
    const url = new URL(baseHref);
    url.search = "";
    url.searchParams.set("s", query);
    url.hash = "";
    return url.href;
  }

  function actorUrl(id) {
    return new URL(`${encodeURIComponent(id)}/`, baseHref).href;
  }

  async function loadSearchCards(query) {
    const key = `gvdb:${baseHref}:search:${query}`;
    const cached = cache.get(key);
    if (Array.isArray(cached)) return cached;
    const html = await getHtml(searchUrl(query));
    const cards = parseSearchCards(html, baseHref);
    cache.set(key, cards);
    return cards;
  }

  /**
   * 关键词搜索的完整结果：WordPress 搜索页有分页，标题检索（例如「猥褻カメラ」）
   * 往往要翻到第 2、3 页才能集齐所有版本的演员卡。只跟随搜索页里的「下一页」链接。
   */
  async function loadAllSearchCards(query) {
    const seen = new Set();
    const cards = [];
    let url = searchUrl(query);
    const visited = new Set();
    for (let page = 0; page < MAX_SEARCH_PAGES && url && !visited.has(url); page += 1) {
      visited.add(url);
      const key = `gvdb:${baseHref}:searchhtml:${url}`;
      let html = cache.get(key);
      if (typeof html !== "string") {
        html = await getHtml(url);
        cache.set(key, html);
      }
      for (const card of parseSearchCards(html, baseHref)) {
        if (seen.has(card.id)) continue;
        seen.add(card.id);
        cards.push(card);
      }
      url = nextSearchPageUrl(html, baseHref);
    }
    return cards;
  }

  function nextSearchPageUrl(html, baseHref) {
    for (const match of String(html ?? "").matchAll(/<a\b[^>]*>/gi)) {
      const tag = match[0];
      if (!/class=["'][^"']*\bpage-numbers\b[^"']*["']/i.test(tag)) continue;
      if (!/\bnext\b/i.test(tag)) continue;
      const href = /\bhref=["']([^"']+)["']/i.exec(tag);
      if (!href) continue;
      try {
        const url = new URL(href[1], baseHref);
        if (SUPPORTED_HOSTS.has(url.hostname.toLowerCase())) return url.href;
      } catch {
        // 忽略无法解析的链接
      }
    }
    return "";
  }

  async function loadActorPage(id) {
    const key = `gvdb:${baseHref}:actor:${id}`;
    const cached = cache.get(key);
    if (cached && typeof cached === "object" && Array.isArray(cached.works)) return cached;
    const url = actorUrl(id);
    const html = await getHtml(url);
    const actor = parseActorPage(html, { actorId: id, pageUrl: url });
    if (!actor.name && !actor.works.length) {
      throw new GvdbError(`GVDB 演员页解析失败，未找到 Name/Works：${url}`, { url });
    }
    cache.set(key, actor);
    return actor;
  }

  function buildWork(group) {
    const code = group.codes[0] || "";
    const headers = [...group.headers];
    const raw = { codes: [...group.codes] };
    if (group.releaseMonth) raw.releaseMonth = group.releaseMonth;
    const actorIds = group.actors.map((actor) => actor.id).filter(Boolean);
    if (actorIds.length) {
      raw.actorIds = actorIds;
      raw.actorUrls = actorIds.map((id) => actorUrl(id));
    }
    if (headers.length) raw.studioTokens = headers;
    return {
      source: info.id,
      externalId: `gvdb:${code}`,
      sourceUrl: searchUrl(code),
      code,
      title: group.title,
      originalTitle: group.title,
      plot: "",
      releaseDate: null,
      runtime: null,
      studio: headers[0] || "",
      label: headers[1] || "",
      series: "",
      director: "",
      rating: null,
      coverUrl: "",
      fanartUrl: "",
      sampleImages: [],
      actors: group.actors.map((actor) => ({ name: actor.name })),
      tags: headers,
      raw,
    };
  }

  async function searchByCode(query, limit) {
    const queryKeys = new Set(codeMatchKeys(query));
    if (!queryKeys.size) return [];
    const variants = [...new Set(codeQueryVariants(query))].slice(0, MAX_CODE_VARIANTS);
    const cardsById = new Map();
    const entries = [];
    const needActorPage = new Map();

    for (const variant of variants) {
      const cards = await loadSearchCards(variant);
      for (const card of cards) {
        if (cardsById.has(card.id)) continue;
        cardsById.set(card.id, card);
        const found = findSummaryEntries(card.summaryText, queryKeys);
        if (found.length && found.every((entry) => entry.complete)) {
          for (const entry of found) {
            entries.push({
              ...entry,
              actorName: card.name,
              actorId: card.id,
              actorUrl: card.url,
            });
          }
        } else {
          needActorPage.set(card.id, card);
        }
      }
    }

    for (const card of needActorPage.values()) {
      const actor = await loadActorPage(card.id);
      const actorName = actor.name || card.name;
      for (const work of actor.works) {
        if (!workMatchesKeys(work.codes, queryKeys)) continue;
        entries.push({
          codes: work.codes,
          title: work.title,
          releaseMonth: work.releaseMonth,
          headerTokens: work.headerTokens,
          actorName,
          actorId: card.id,
          actorUrl: card.url,
        });
      }
    }

    const groups = aggregateEntries(entries);
    const ranked = groups
      .map((group) => ({ group, rank: codeRank(buildWork(group), query), order: group.order }))
      .sort((a, b) => b.rank - a.rank || a.order - b.order);
    return ranked.slice(0, limit).map((item) => buildWork(item.group));
  }

  async function searchByName(query, limit) {
    const cards = await loadAllSearchCards(query);
    const matched = [];
    const titleMatched = [];
    for (const card of cards) {
      const score = actorNameScore(card.name, query);
      if (score > 0) matched.push({ card, score });
      // ?s= 也会按作品标题命中演员卡（例如「猥褻カメラ」命中多位演员的出演列表），
      // 这些卡只在作品标题本身匹配时才收录对应作品，不再只认演员名。
      else if (workTitleMatches(card.summaryText, query)) titleMatched.push(card);
    }
    if (!matched.length && !titleMatched.length) return [];
    matched.sort((a, b) => b.score - a.score);

    const entries = [];
    const nameCards = matched.slice(0, MAX_ACTOR_CARDS).map((item) => item.card);
    const titleCards = titleMatched.slice(0, MAX_TITLE_ACTOR_CARDS);
    const nameIds = new Set(nameCards.map((card) => card.id));
    const queue = [];
    const queuedIds = new Set();
    for (const card of [...nameCards, ...titleCards]) {
      if (queuedIds.has(card.id)) continue;
      queuedIds.add(card.id);
      queue.push(card);
    }
    const titleOnly = new Set(titleCards.filter((card) => !nameIds.has(card.id)).map((card) => card.id));
    for (const card of queue) {
      const actor = await loadActorPage(card.id);
      const actorName = actor.name || card.name;
      const onlyTitleMatches = titleOnly.has(card.id);
      for (const work of actor.works) {
        if (onlyTitleMatches && !workTitleMatches(work.title, query)) continue;
        entries.push({
          codes: work.codes,
          title: work.title,
          releaseMonth: work.releaseMonth,
          headerTokens: work.headerTokens,
          actorName,
          actorId: card.id,
          actorUrl: card.url,
        });
      }
    }
    return aggregateEntries(entries).slice(0, limit).map(buildWork);
  }

  async function searchInternal(query, limit) {
    if (isCodeLike(query)) return searchByCode(query, limit);
    return searchByName(query, limit);
  }

  function resolveRef(ref) {
    let value = ref;
    if (value && typeof value === "object") {
      value = value.externalId || value.sourceUrl || value.url || value.code || "";
    }
    if (typeof value !== "string" || !value.trim()) throw new GvdbError("GVDB 详情引用为空");
    value = value.trim();

    if (/^gvdb:/i.test(value)) {
      const code = value.slice("gvdb:".length).trim();
      if (!isCodeLike(code)) throw new GvdbError(`无效的 GVDB 作品编号：${code || value}`);
      return { type: "code", query: cleanCode(code) };
    }

    if (/^https?:\/\//i.test(value)) {
      let url;
      try {
        url = new URL(value);
      } catch {
        throw new GvdbError(`无效的 GVDB URL：${value}`);
      }
      if (!supportsUrl(url.href)) {
        throw new GvdbError(`不是 GVDB 域名（md.gvdb.org / gvdb.org）的 URL：${value}`);
      }
      const actorMatch = /^\/(\d+)\/?$/.exec(url.pathname);
      if (actorMatch) return { type: "actor", id: actorMatch[1], url: url.href };
      if (url.pathname === "/" || url.pathname === "" || /^\/search\/?$/i.test(url.pathname)) {
        const query = (url.searchParams.get("s") || "").trim();
        if (!query) throw new GvdbError("GVDB 搜索 URL 缺少 s 查询参数");
        return { type: "query", query };
      }
      throw new GvdbError(`不支持的 GVDB 页面 URL（需要 ?s=<关键词> 或 /<演员数字ID>/）：${value}`);
    }

    if (isCodeLike(value)) return { type: "code", query: cleanCode(value) };
    throw new GvdbError(`无法识别的 GVDB 详情引用（需要 gvdb:<番号>、搜索 URL 或演员页 URL）：${value}`);
  }

  async function fetchDetailInternal(ref) {
    const target = resolveRef(ref);

    if (target.type === "actor") {
      const actor = await loadActorPage(target.id);
      if (!actor.works.length) {
        throw new GvdbError(`GVDB 演员页没有可识别的作品：${actor.actorUrl}`, { url: actor.actorUrl });
      }
      if (actor.works.length > 1) {
        const sample = actor.works.slice(0, 5).map((work) => work.codes[0]).join("、");
        throw new GvdbError(
          `GVDB 演员页「${actor.name || target.id}」包含 ${actor.works.length} 部作品（${sample}…），无法确定单一作品；请改用 gvdb:<番号> 或 ?s=<番号> 指定。`,
          { url: actor.actorUrl },
        );
      }
      const entries = actor.works.map((work) => ({
        ...work,
        actorName: actor.name,
        actorId: target.id,
        actorUrl: actor.actorUrl,
      }));
      return buildWork(aggregateEntries(entries)[0]);
    }

    if (target.type === "code") {
      const works = await searchInternal(target.query, 1);
      if (!works.length) throw new GvdbError(`GVDB 未找到作品：${target.query}`);
      return works[0];
    }

    // type === "query": 搜索 URL
    const works = await searchInternal(target.query, MAX_RESULTS);
    if (!works.length) throw new GvdbError(`GVDB 未找到与查询匹配的作品：${target.query}`);
    if (works.length === 1) return works[0];
    if (isCodeLike(target.query)) return works[0];
    throw new GvdbError(
      `GVDB 查询「${target.query}」匹配到 ${works.length} 部作品，无法确定单一作品；请改用 gvdb:<番号> 指定。`,
    );
  }

  return {
    info,
    supportsUrl,
    async search(query, searchOptions = {}) {
      const keyword = query === undefined || query === null ? "" : String(query).replace(/\s+/g, " ").trim();
      if (!keyword) return [];
      const limit = normalizeLimit(searchOptions && searchOptions.limit !== undefined ? searchOptions.limit : 8);
      if (limit === 0) return [];
      return enqueue(() => searchInternal(keyword, limit));
    },
    async fetchDetail(ref) {
      return enqueue(() => fetchDetailInternal(ref));
    },
    /**
     * 按演员名找 GVDB 演员卡上的头像缩略图（用于「刮削演员海报」）。
     * 只认名字能对上的演员卡；找不到返回 null。返回的地址是演员头像，不是作品封面。
     */
    async findActorAvatar(name) {
      const query = name === undefined || name === null ? "" : String(name).replace(/\s+/g, " ").trim();
      if (!query) return null;
      return enqueue(async () => {
        const cards = await loadAllSearchCards(query);
        let best = null;
        for (const card of cards) {
          if (!card.avatarUrl) continue;
          const score = actorNameScore(card.name, query);
          if (score <= 0) continue;
          if (!best || score > best.score) best = { card, score };
        }
        if (!best) return null;
        return {
          name: best.card.name,
          id: best.card.id,
          avatarUrl: best.card.avatarUrl,
          url: best.card.url,
          score: best.score,
        };
      });
    },
  };
}
