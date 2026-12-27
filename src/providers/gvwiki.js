// GV WiKi provider: server-rendered search (GET CSRF -> POST -> 302 GET) + detail pages.

import { codeMatchKeys, workCodeKeys } from "../codes.js";
import { isPlaceholderImageUrl } from "../images.js";

export const info = {
  id: "gvwiki",
  name: "GV WiKi",
  homepage: "https://www.gvwiki.com/",
  description: "GV WiKi 在线作品资料库：按关键词查询，解析编号、发行日、公司、系列、简介、评分、演员、标签与封面剧照。",
  mode: "按需查询",
  hosts: ["www.gvwiki.com", "gvwiki.com"],
  // GV WiKi 的搜索索引对连字符写法不稳定：KPP0998 用紧凑写法命中，
  // KPP-0622 却需要带连字符。常规写法全部失败后再用官方连字符写法兜底。
  hyphenFallback: true,
};

export class GwWikiError extends Error {
  constructor(message, { status = null, url = "", cause } = {}) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = "GwWikiError";
    this.status = status;
    this.url = url;
  }
}

const DEFAULT_BASE_URL = "https://www.gvwiki.com/";
const DEFAULT_DELAY_MS = 950;
const DEFAULT_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const SUPPORTED_HOSTS = new Set(info.hosts.map((h) => h.toLowerCase()));
const MAX_REDIRECTS = 5;
const MAX_RESULTS = 20;
const MIN_DETAIL_FETCH = 4;
const RATE_LIMIT_RE = /検索回数|上限に達|時間を置いて|しばらく(?:お待ち|お時間)|アクセスが集中|レート制限|rate limit/i;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const ID_RE = /^[A-Za-z0-9_-]+$/;
const CODE_QUERY_RE = /^[A-Z]{2,8}[-_]?\d{1,6}(?:[-_][A-Z0-9]{1,8})?$/i;
const TRACKING_HEADERS = ["authorization", "proxy-authorization", "cookie", "origin", "referer"];

const NAMED_ENTITIES = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00a0",
  iexcl: "¡", cent: "¢", pound: "£", curren: "¤", yen: "¥", brvbar: "¦",
  sect: "§", uml: "¨", copy: "©", ordf: "ª", laquo: "«", not: "¬",
  shy: "\u00ad", reg: "®", macr: "¯", deg: "°", plusmn: "±", sup2: "²",
  sup3: "³", acute: "´", micro: "µ", para: "¶", middot: "·", cedil: "¸",
  sup1: "¹", ordm: "º", raquo: "»", frac14: "¼", frac12: "½", frac34: "¾",
  iquest: "¿", times: "×", divide: "÷", Agrave: "À", Aacute: "Á", Acirc: "Â",
  Atilde: "Ã", Auml: "Ä", Aring: "Å", AElig: "Æ", Ccedil: "Ç", Egrave: "È",
  Eacute: "É", Ecirc: "Ê", Euml: "Ë", Igrave: "Ì", Iacute: "Í", Icirc: "Î",
  Iuml: "Ï", ETH: "Ð", Ntilde: "Ñ", Ograve: "Ò", Oacute: "Ó", Ocirc: "Ô",
  Otilde: "Õ", Ouml: "Ö", Oslash: "Ø", Ugrave: "Ù", Uacute: "Ú", Ucirc: "Û",
  Uuml: "Ü", Yacute: "Ý", THORN: "Þ", szlig: "ß", agrave: "à", aacute: "á",
  acirc: "â", atilde: "ã", auml: "ä", aring: "å", aelig: "æ", ccedil: "ç",
  egrave: "è", eacute: "é", ecirc: "ê", euml: "ë", igrave: "ì", iacute: "í",
  icirc: "î", iuml: "ï", eth: "ð", ntilde: "ñ", ograve: "ò", oacute: "ó",
  ocirc: "ô", otilde: "õ", ouml: "ö", oslash: "ø", ugrave: "ù", uacute: "ú",
  ucirc: "û", uuml: "ü", yacute: "ý", thorn: "þ", yuml: "ÿ",
  OElig: "Œ", oelig: "œ", Scaron: "Š", scaron: "š", Yuml: "Ÿ", fnof: "ƒ",
  circ: "ˆ", tilde: "˜", ensp: "\u2002", emsp: "\u2003", thinsp: "\u2009",
  zwnj: "\u200c", zwj: "\u200d", lrm: "\u200e", rlm: "\u200f",
  ndash: "–", mdash: "—", lsquo: "‘", rsquo: "’", sbquo: "‚", ldquo: "“",
  rdquo: "”", bdquo: "„", dagger: "†", Dagger: "‡", bull: "•", hellip: "…",
  permil: "‰", lsaquo: "‹", rsaquo: "›", euro: "€", trade: "™",
  larr: "←", uarr: "↑", rarr: "→", darr: "↓", harr: "↔", crarr: "↵",
  lArr: "⇐", uArr: "⇑", rArr: "⇒", dArr: "⇓", hArr: "⇔",
  forall: "∀", part: "∂", exist: "∃", empty: "∅", nabla: "∇", isin: "∈",
  notin: "∉", ni: "∋", prod: "∏", sum: "∑", minus: "−", lowast: "∗",
  radic: "√", prop: "∝", infin: "∞", ang: "∠", and: "∧", or: "∨",
  cap: "∩", cup: "∪", int: "∫", there4: "∴", sim: "∼", cong: "≅",
  asymp: "≈", ne: "≠", equiv: "≡", le: "≤", ge: "≥", sub: "⊂", sup: "⊃",
  nsub: "⊄", sube: "⊆", supe: "⊇", oplus: "⊕", otimes: "⊗", perp: "⊥",
  sdot: "⋅", lceil: "⌈", rceil: "⌉", lfloor: "⌊", rfloor: "⌋",
  lang: "〈", rang: "〉", loz: "◊", spades: "♠", clubs: "♣", hearts: "♥",
  diams: "♦", oline: "‾", frasl: "⁄", weierp: "℘", image: "ℑ", real: "ℜ",
  alefsym: "ℵ", alpha: "α", beta: "β", gamma: "γ", delta: "δ", epsilon: "ε",
  zeta: "ζ", eta: "η", theta: "θ", iota: "ι", kappa: "κ", lambda: "λ",
  mu: "μ", nu: "ν", xi: "ξ", omicron: "ο", pi: "π", rho: "ρ", sigma: "σ",
  tau: "τ", upsilon: "υ", phi: "φ", chi: "χ", psi: "ψ", omega: "ω",
  Alpha: "Α", Beta: "Β", Gamma: "Γ", Delta: "Δ", Epsilon: "Ε", Zeta: "Ζ",
  Eta: "Η", Theta: "Θ", Iota: "Ι", Kappa: "Κ", Lambda: "Λ", Mu: "Μ", Nu: "Ν",
  Xi: "Ξ", Omicron: "Ο", Pi: "Π", Rho: "Ρ", Sigma: "Σ", Tau: "Τ",
  Upsilon: "Υ", Phi: "Φ", Chi: "Χ", Psi: "Ψ", Omega: "Ω",
};

const CP1252_C1 = {
  0x80: 0x20ac, 0x82: 0x201a, 0x83: 0x0192, 0x84: 0x201e, 0x85: 0x2026,
  0x86: 0x2020, 0x87: 0x2021, 0x88: 0x02c6, 0x89: 0x2030, 0x8a: 0x0160,
  0x8b: 0x2039, 0x8c: 0x0152, 0x8e: 0x017d, 0x91: 0x2018, 0x92: 0x2019,
  0x93: 0x201c, 0x94: 0x201d, 0x95: 0x2022, 0x96: 0x2013, 0x97: 0x2014,
  0x98: 0x02dc, 0x99: 0x2122, 0x9a: 0x0161, 0x9b: 0x203a, 0x9c: 0x0153,
  0x9e: 0x017e, 0x9f: 0x0178,
};

function escapeRegExp(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function fromCodePointSafe(cp) {
  if (!Number.isInteger(cp) || cp < 0 || cp > 0x10ffff) return null;
  if (cp >= 0xd800 && cp <= 0xdfff) return null;
  return String.fromCodePoint(cp);
}

function decodeEntities(input) {
  return String(input ?? "").replace(/&(?:#(\d+)|#[xX]([0-9a-fA-F]+)|([a-zA-Z][a-zA-Z0-9]+));/g, (whole, dec, hex, name) => {
    if (dec !== undefined) {
      let cp = Number.parseInt(dec, 10);
      if (cp >= 0x80 && cp <= 0x9f && CP1252_C1[cp]) cp = CP1252_C1[cp];
      return fromCodePointSafe(cp) ?? whole;
    }
    if (hex !== undefined) return fromCodePointSafe(Number.parseInt(hex, 16)) ?? whole;
    return Object.hasOwn(NAMED_ENTITIES, name) ? NAMED_ENTITIES[name] : whole;
  });
}

function stripTags(html) {
  return String(html ?? "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<(script|style|noscript|template)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, " ")
    .replace(/<[^>]*>/g, "");
}

function collapseText(input) {
  return String(input ?? "").replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();
}

function decodeText(html) {
  return collapseText(decodeEntities(stripTags(html)));
}

function getAttr(tagHtml, attrName) {
  const re = new RegExp(`(?:^|\\s)${escapeRegExp(attrName)}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i");
  const m = re.exec(tagHtml);
  return m ? (m[1] ?? m[2] ?? m[3] ?? "").trim() : "";
}

function hasClass(tagHtml, className) {
  const m = /\bclass\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(tagHtml);
  if (!m) return false;
  return (m[1] ?? m[2] ?? "").split(/\s+/).includes(className);
}

function headerValue(headers, name) {
  if (!headers) return "";
  const lower = name.toLowerCase();
  if (typeof headers.get === "function") return headers.get(name) ?? "";
  if (Array.isArray(headers)) {
    const hit = headers.find(([k]) => String(k).toLowerCase() === lower);
    return hit ? String(hit[1]) : "";
  }
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === lower) return Array.isArray(v) ? v.join(", ") : String(v ?? "");
  }
  return "";
}

function getSetCookies(res) {
  const headers = res?.headers;
  if (headers && typeof headers.getSetCookie === "function") {
    const list = headers.getSetCookie();
    if (Array.isArray(list) && list.length) return list;
  }
  if (headers && typeof headers.raw === "function") {
    try {
      const raw = headers.raw()["set-cookie"];
      if (Array.isArray(raw)) return raw;
    } catch {
      // fall through
    }
  }
  const raw = headerValue(headers, "set-cookie");
  if (!raw) return [];
  const joined = Array.isArray(raw) ? raw.join("\n") : String(raw);
  return joined.split(/\n|,(?=\s*[^;,=\s]+\s*=)/).map((s) => s.trim()).filter(Boolean);
}

class MemoryCookieJar {
  constructor() {
    this.cookies = new Map();
  }

  store(res, url) {
    const host = url.hostname.toLowerCase();
    for (const line of getSetCookies(res)) {
      const parts = line.split(";").map((p) => p.trim()).filter(Boolean);
      if (!parts.length) continue;
      const first = parts[0];
      const eq = first.indexOf("=");
      if (eq <= 0) continue;
      const name = first.slice(0, eq).trim();
      const value = first.slice(eq + 1).trim();
      if (!name) continue;
      let domain = "";
      let hostOnly = true;
      let path = "/";
      let secure = false;
      let expiresAt = null;
      let maxAge = null;
      for (const attr of parts.slice(1)) {
        const i = attr.indexOf("=");
        const key = (i < 0 ? attr : attr.slice(0, i)).trim().toLowerCase();
        const val = i < 0 ? "" : attr.slice(i + 1).trim();
        if (key === "domain" && val) {
          domain = val.replace(/^\./, "").toLowerCase();
          hostOnly = false;
        } else if (key === "path" && val.startsWith("/")) {
          path = val;
        } else if (key === "secure") {
          secure = true;
        } else if (key === "max-age") {
          const n = Number(val);
          if (Number.isFinite(n)) maxAge = n;
        } else if (key === "expires") {
          const t = Date.parse(val);
          if (Number.isFinite(t)) expiresAt = t;
        }
      }
      if (!hostOnly && domain && !(host === domain || host.endsWith("." + domain))) continue;
      if (maxAge !== null) expiresAt = Date.now() + maxAge * 1000;
      const cookieDomain = hostOnly ? host : domain;
      const key = `${cookieDomain}|${path}|${name}`;
      if (expiresAt !== null && expiresAt <= Date.now()) {
        this.cookies.delete(key);
        continue;
      }
      this.cookies.set(key, { name, value, domain: cookieDomain, hostOnly, path, secure, expiresAt });
    }
  }

  header(url) {
    const host = url.hostname.toLowerCase();
    const reqPath = url.pathname || "/";
    const now = Date.now();
    const out = [];
    for (const [key, c] of this.cookies) {
      if (c.expiresAt !== null && c.expiresAt <= now) {
        this.cookies.delete(key);
        continue;
      }
      if (c.hostOnly ? host !== c.domain : !(host === c.domain || host.endsWith("." + c.domain))) continue;
      const pathOk = c.path === "/" || reqPath === c.path || reqPath.startsWith(c.path.endsWith("/") ? c.path : c.path + "/");
      if (!pathOk) continue;
      if (c.secure && url.protocol !== "https:") continue;
      out.push(`${c.name}=${c.value}`);
    }
    return out.join("; ");
  }
}

function setHeader(headers, name, value) {
  removeHeader(headers, name);
  headers[name] = value;
}

function removeHeader(headers, name) {
  const lower = name.toLowerCase();
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === lower) delete headers[key];
  }
}

function absoluteUrl(raw, baseUrl) {
  const value = decodeEntities(String(raw ?? "").trim());
  if (!value || /^(?:data|javascript|blob):/i.test(value)) return "";
  try {
    const u = new URL(value, baseUrl);
    return /^https?:$/.test(u.protocol) ? u.href : "";
  } catch {
    return "";
  }
}

function normalizeCodePart(input) {
  let s = String(input ?? "").normalize("NFKC").trim();
  s = s.replace(/^[\[【「『(（]+|[\]】」』)）]+$/g, "").trim();
  s = s.replace(/[\s\u3000]+/g, "");
  const suffix = /[_-](?:DVD|BD|BLU-?RAY|DL|DOWNLOAD|WEB|RENTAL)$/i;
  let prev;
  do {
    prev = s;
    s = s.replace(suffix, "");
  } while (s !== prev);
  return s.toUpperCase();
}

function normalizeCode(input) {
  const first = String(input ?? "").normalize("NFKC").split(/[\/／,，;；|｜]+/)[0] ?? "";
  return normalizeCodePart(first);
}

function extractCodes(rawIdText, ld) {
  const out = [];
  const push = (value) => {
    const code = normalizeCode(value);
    if (code && !out.includes(code)) out.push(code);
  };
  if (rawIdText) {
    for (const part of String(rawIdText).normalize("NFKC").split(/[\/／,，;；|｜]+/)) push(part);
  }
  if (!out.length && ld) {
    const name = String(ld.headline || ld.name || "");
    const m = /^\s*[\[【]([^\]】]+)[\]】]/.exec(name);
    if (m) push(m[1]);
  }
  return out;
}

function queryCode(query) {
  const s = String(query ?? "").normalize("NFKC").trim().replace(/^[\[【(（]+|[\]】)）]+$/g, "").trim();
  if (!s || /[\s\u3000]{2,}/.test(s)) return "";
  const compressed = s.replace(/[\s\u3000]+/g, "");
  const code = normalizeCode(compressed);
  return CODE_QUERY_RE.test(code) ? code : "";
}

function normalizeSearchText(input) {
  return String(input ?? "").normalize("NFKC").toLowerCase().replace(/[\s\u3000]+/g, " ").trim();
}

function compactText(input) {
  return String(input ?? "").normalize("NFKC").toLowerCase().replace(/[^a-z0-9\u3040-\u30ff\u3400-\u9fff]+/g, "");
}

function bigramDice(a, b) {
  if (a.length < 2 || b.length < 2) return 0;
  const counts = new Map();
  for (let i = 0; i < a.length - 1; i++) {
    const g = a.slice(i, i + 2);
    counts.set(g, (counts.get(g) || 0) + 1);
  }
  let overlap = 0;
  for (let i = 0; i < b.length - 1; i++) {
    const g = b.slice(i, i + 2);
    const n = counts.get(g) || 0;
    if (n > 0) {
      overlap += 1;
      counts.set(g, n - 1);
    }
  }
  return (2 * overlap) / (a.length - 1 + (b.length - 1));
}

function workCodes(work) {
  const codes = [];
  const add = (value) => {
    const code = normalizeCode(value);
    if (code && !codes.includes(code)) codes.push(code);
  };
  add(work.code);
  if (work.raw && Array.isArray(work.raw.codes)) work.raw.codes.forEach(add);
  return codes;
}

function codeQueryMatchesWork(queryCode, work) {
  const queryKeys = codeMatchKeys(queryCode);
  if (!queryKeys.length) return false;
  const candidateKeys = workCodeKeys(work).keys;
  return queryKeys.some((key) => candidateKeys.has(key));
}

// 相关度只由查询词与作品编号/标题决定；0 分表示站点补齐的无关推荐卡片。
function relevanceScore(query, work) {
  const qNorm = normalizeSearchText(query);
  const qCompact = compactText(query);
  if (!qCompact) return 0;
  let score = 0;
  const qCode = queryCode(query);
  const codes = workCodes(work);
  if (qCode) {
    // 支持补零、连字符、PDR↔KPAN 别名，以及详情页 raw.codes 中同时列出的旧/新番号。
    if (codeQueryMatchesWork(qCode, work)) score += 2000;
    else if (codes.some((c) => c.startsWith(qCode) || (qCode.length >= 3 && c.includes(qCode)))) score += 350;
  }
  const tCompact = compactText(work.title);
  if (!tCompact) return score;
  if (tCompact === qCompact) {
    score += 1200;
  } else if (qCompact.length >= 2 && tCompact.includes(qCompact)) {
    score += 800 + Math.round((150 * qCompact.length) / tCompact.length);
  } else {
    const tokens = qNorm.match(/[a-z0-9\u3040-\u30ff\u3400-\u9fff]+/g) || [];
    if (tokens.length > 1) {
      const usable = tokens.map(compactText).filter(Boolean);
      const matched = usable.filter((t) => tCompact.includes(t)).length;
      const coverage = usable.length ? matched / usable.length : 0;
      if (usable.length > 1 && coverage >= 0.6) {
        score += 300 + Math.round(300 * coverage);
      } else {
        const dice = bigramDice(qCompact, tCompact);
        if (dice >= 0.5) score += Math.round(400 * dice);
      }
    } else {
      const dice = bigramDice(qCompact, tCompact);
      if (dice >= 0.5) score += Math.round(400 * dice);
    }
  }
  return score;
}

function extractJsonLd(html) {
  const found = [];
  const re = /<script\b[^>]*\btype\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  for (const m of html.matchAll(re)) {
    let parsed;
    try {
      parsed = JSON.parse(m[1].trim());
    } catch {
      continue;
    }
    const queue = Array.isArray(parsed) ? parsed.slice() : [parsed];
    while (queue.length) {
      const item = queue.shift();
      if (!item || typeof item !== "object") continue;
      if (Array.isArray(item["@graph"])) queue.push(...item["@graph"]);
      found.push(item);
    }
  }
  return found.find((x) => x["@type"] && /Article|VideoObject|CreativeWork/i.test(String(x["@type"]))) || found[0] || null;
}

function extractElementInner(html, id) {
  const cleaned = html.replace(/<(script|style|noscript|template)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, "");
  const open = new RegExp(`<([a-zA-Z][\\w:-]*)\\b[^>]*\\bid\\s*=\\s*["']${escapeRegExp(id)}["'][^>]*>`, "i").exec(cleaned);
  if (!open) return null;
  const tag = open[1];
  const start = open.index + open[0].length;
  const tagRe = new RegExp(`<\\/?${tag}\\b[^>]*>`, "gi");
  tagRe.lastIndex = start;
  let depth = 1;
  for (let m; (m = tagRe.exec(cleaned)); ) {
    if (/^<\//.test(m[0])) depth -= 1;
    else depth += 1;
    if (depth === 0) return cleaned.slice(start, m.index);
  }
  return null;
}

function extractPlot(html) {
  let inner = extractElementInner(html, "plot-box");
  if (inner === null) return "";
  inner = inner.replace(/<(?:block|ins)\b[\s\S]*$/i, "");
  inner = inner.replace(/<br\s*\/?>/gi, "\n").replace(/<\/(?:p|div|li|h[1-6])\s*>/gi, "\n");
  let text = decodeEntities(inner.replace(/<!--[\s\S]*?-->/g, "").replace(/<[^>]*>/g, ""));
  text = text.replace(/\r\n?/g, "\n").replace(/\u00a0/g, " ").replace(/[\u200b-\u200d\ufeff]/g, "");
  text = text.split("\n").map((line) => line.replace(/[ \t\f\v]+/g, " ").trim()).join("\n");
  return text.replace(/\n{3,}/g, "\n\n").trim();
}

function extractTableRows(html) {
  const rows = [];
  for (const tr of html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const cells = [...tr[1].matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi)].map((m) => m[1]);
    if (cells.length < 2) continue;
    rows.push({
      label: decodeText(cells[0]).replace(/[:：]\s*$/, "").toLowerCase(),
      valueHtml: cells[1],
      valueText: decodeText(cells[1]),
    });
  }
  return rows;
}

function firstRow(rows, labels) {
  for (const label of labels) {
    const hit = rows.find((r) => r.label === label);
    if (hit) return hit;
  }
  return null;
}

function parseDate(text) {
  const m = /(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})/.exec(String(text ?? ""));
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
  return `${String(y).padStart(4, "0")}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

function parseRuntime(text) {
  const s = normalizeSearchText(text);
  let m = /(\d{1,4})\s*(?:min(?:ute)?s?|分)/.exec(s);
  if (m) return Number(m[1]);
  m = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(s);
  if (m) {
    if (m[3] !== undefined) return Number(m[1]) * 60 + Number(m[2]);
    return Number(m[1]) * 60 + Number(m[2]);
  }
  return null;
}

function parseRating(html) {
  let rating = null;
  let ratingText = "";
  let views = null;
  const re = /class\s*=\s*["'][^"']*\bnotification\b[^"']*\bscore\b[^"']*["'][^>]*>\s*([^<]*?)\s*</gi;
  for (const m of html.matchAll(re)) {
    const text = decodeText(m[1]);
    if (!text) continue;
    if (/%|％/.test(text)) {
      const value = Number.parseFloat(text.replace(/[％%]/g, ""));
      if (Number.isFinite(value) && value >= 0 && value <= 100) {
        rating = Math.round(value * 0.05 * 100) / 100;
        ratingText = text;
      }
    } else if (views === null && /^\d+$/.test(text.replace(/,/g, ""))) {
      views = Number.parseInt(text.replace(/,/g, ""), 10);
    }
  }
  return { rating, ratingText, views };
}

function extractTags(valueHtml) {
  const tags = [];
  const add = (value) => {
    const t = decodeText(value);
    if (t && !tags.includes(t)) tags.push(t);
  };
  const re = /<(?:button|span|a)\b[^>]*\bclass\s*=\s*["'][^"']*\btag\b[^"']*["'][^>]*>([\s\S]*?)<\/(?:button|span|a)>/gi;
  for (const m of valueHtml.matchAll(re)) add(m[1]);
  if (!tags.length) {
    for (const part of decodeText(valueHtml).split(/[,，、|｜\n]+/)) {
      if (part.trim()) add(part);
    }
  }
  return tags;
}

function extractModels(html) {
  const actors = [];
  const seen = new Set();
  const re = /<(p|span|div)\b[^>]*\bclass\s*=\s*["'][^"']*\bmodel-name\b[^"']*["'][^>]*>([\s\S]*?)<\/\1>/gi;
  for (const m of html.matchAll(re)) {
    const name = decodeText(m[2]);
    if (name && !seen.has(name)) {
      seen.add(name);
      actors.push({ name });
    }
  }
  return actors;
}

function extractImages(html, ld, baseUrl) {
  const images = [];
  const add = (value) => {
    const raw = typeof value === "string" ? value : value && typeof value === "object" ? (value.url || value.contentUrl || "") : "";
    const url = absoluteUrl(raw, baseUrl);
    // GV WiKi 没有封面时会返回 /static/app/img/no-image.webp；这不是作品图，必须跳过。
    if (url && !isPlaceholderImageUrl(url) && !images.includes(url)) images.push(url);
  };
  if (ld && ld.image) {
    const list = Array.isArray(ld.image) ? ld.image : [ld.image];
    list.forEach(add);
  }
  if (!images.length) {
    const re = /<div\b[^>]*\bclass\s*=\s*["'][^"']*\bswiper-slide\b[^"']*["'][^>]*>\s*<img\b[^>]*>/gi;
    for (const m of html.matchAll(re)) {
      add(getAttr(m[0], "data-src") || getAttr(m[0], "src") || getAttr(m[0], "data-original"));
    }
  }
  return images;
}

function parseDetailHtml(html, { externalId, sourceUrl, baseUrl }) {
  const ld = extractJsonLd(html);
  let title = "";
  const h1 = /<h1\b[^>]*>([\s\S]*?)<\/h1>/i.exec(html);
  if (h1) title = decodeText(h1[1]);
  if (!title && ld) {
    title = decodeText(String(ld.headline || ld.name || "")).replace(/^\s*[\[【][^\]】]+[\]】]\s*/, "").trim();
  }
  if (!title) {
    const t = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(html);
    if (t) title = decodeText(t[1]).replace(/\s*[|｜-]\s*GV WiKi\s*$/i, "").replace(/^\s*[\[【][^\]】]+[\]】]\s*/, "").trim();
  }

  const rows = extractTableRows(html);
  const idRow = firstRow(rows, ["id", "番号", "品番"]);
  const codes = extractCodes(idRow ? idRow.valueText : "", ld);
  const releaseRow = firstRow(rows, ["release date", "release", "発売日", "配信開始日", "発売日・配信日"]);
  const seriesRow = firstRow(rows, ["series", "シリーズ"]);
  const companyRow = firstRow(rows, ["company", "studio", "maker", "メーカー", "会社", "販売会社"]);
  const labelRow = firstRow(rows, ["label", "レーベル", "brand"]);
  const directorRow = firstRow(rows, ["director", "監督"]);
  const runtimeRow = firstRow(rows, ["runtime", "duration", "収録時間", "再生時間"]);
  const tagRow = firstRow(rows, ["tag", "tags", "タグ"]);
  const buyRow = firstRow(rows, ["buy", "購入", "販売"]);

  let buyUrl = "";
  if (buyRow) {
    const a = /<a\b[^>]*>/i.exec(buyRow.valueHtml);
    if (a) buyUrl = absoluteUrl(getAttr(a[0], "href"), baseUrl);
  }
  const { rating, ratingText, views } = parseRating(html);
  const images = extractImages(html, ld, baseUrl);
  const plot = extractPlot(html);

  const raw = {};
  if (codes.length) raw.codes = codes;
  if (ratingText) raw.ratingText = ratingText;
  if (views !== null) raw.views = views;
  if (buyUrl) raw.buyUrl = buyUrl;
  if (ld && ld.datePublished) raw.datePublished = String(ld.datePublished);

  return {
    source: info.id,
    externalId,
    sourceUrl,
    code: codes[0] || "",
    title,
    originalTitle: title,
    plot,
    releaseDate: releaseRow ? parseDate(releaseRow.valueText) : null,
    runtime: runtimeRow ? parseRuntime(runtimeRow.valueText) : null,
    studio: companyRow ? companyRow.valueText : "",
    label: labelRow ? labelRow.valueText : "",
    series: seriesRow ? seriesRow.valueText : "",
    director: directorRow ? directorRow.valueText : "",
    rating,
    coverUrl: images[0] || "",
    fanartUrl: images[1] || "",
    sampleImages: images.slice(1),
    actors: extractModels(html),
    tags: tagRow ? extractTags(tagRow.valueHtml) : [],
    raw,
  };
}

function parseSearchCards(html, baseUrl) {
  const cards = [];
  const seen = new Set();
  const anchorRe = /<a\b([^>]*\bhref\s*=\s*["']([^"']+)["'][^>]*)>([\s\S]*?)<\/a>/gi;
  for (const m of html.matchAll(anchorRe)) {
    let u;
    try {
      u = new URL(decodeEntities(m[2]).trim(), baseUrl);
    } catch {
      continue;
    }
    if (!/^https?:$/.test(u.protocol) || !SUPPORTED_HOSTS.has(u.hostname.toLowerCase())) continue;
    const pm = /^\/video\/([^/]+)\/?$/.exec(u.pathname);
    if (!pm) continue;
    let externalId;
    try {
      externalId = decodeURIComponent(pm[1]);
    } catch {
      continue;
    }
    if (!ID_RE.test(externalId) || seen.has(externalId)) continue;
    const inner = m[3];
    if (!/\bvideo-box\b/.test(inner)) continue;
    const tm = /<p\b[^>]*\bclass\s*=\s*["'][^"']*\bhas-text-weight-bold\b[^"']*["'][^>]*>([\s\S]*?)<\/p>/i.exec(inner);
    const title = tm ? decodeText(tm[1]) : "";
    if (!title) continue;
    const bg = /\bdata-bg\s*=\s*["']([^"']+)["']/i.exec(inner) || /\bdata-src\s*=\s*["']([^"']+)["']/i.exec(inner) || /<img\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/i.exec(inner);
    const rt = /<span\b[^>]*\bclass\s*=\s*["'][^"']*\btag\b[^"']*\bis-primary\b[^"']*["'][^>]*>([\s\S]*?)<\/span>/i.exec(inner);
    seen.add(externalId);
    cards.push({
      externalId,
      title,
      cardImageUrl: bg ? absoluteUrl(bg[1], baseUrl) : "",
      cardRatingText: rt ? decodeText(rt[1]) : "",
    });
  }
  return cards;
}

function extractCsrfToken(html) {
  for (const m of html.matchAll(/<input\b[^>]*>/gi)) {
    const tag = m[0];
    if (getAttr(tag, "name") !== "csrfmiddlewaretoken") continue;
    const value = decodeEntities(getAttr(tag, "value")).trim();
    if (value) return value;
  }
  return null;
}

function cloneWork(work) {
  return structuredClone(work);
}

export function createProvider(options = {}) {
  let base;
  try {
    base = new URL(options.baseUrl || DEFAULT_BASE_URL);
  } catch (err) {
    throw new GwWikiError(`GV WiKi baseUrl 无效：${err.message}`, { cause: err });
  }
  if (!/^https?:$/.test(base.protocol)) throw new GwWikiError("GV WiKi baseUrl 仅支持 http(s)");
  const baseHref = base.href.endsWith("/") ? base.href : base.href + "/";
  const origin = base.origin;
  const delayMs = Number.isFinite(Number(options.delayMs)) && Number(options.delayMs) >= 0 ? Number(options.delayMs) : DEFAULT_DELAY_MS;
  const userAgent = typeof options.userAgent === "string" && options.userAgent.trim() ? options.userAgent.trim() : DEFAULT_USER_AGENT;
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  if (typeof fetchImpl !== "function") throw new GwWikiError("当前环境没有可用的 fetchImpl");
  const cache = options.cache instanceof Map ? options.cache : new Map();
  const jar = new MemoryCookieJar();

  let queue = Promise.resolve();
  let lastRequestEnd = -Infinity;
  const now = () => performance.now();

  function enqueue(task) {
    const run = queue.then(task);
    queue = run.then(() => undefined, () => undefined);
    return run;
  }

  async function pacedFetch(url, init) {
    for (;;) {
      const elapsed = now() - lastRequestEnd;
      if (elapsed >= delayMs) break;
      await new Promise((resolve) => setTimeout(resolve, Math.ceil(delayMs - elapsed)));
    }
    try {
      return await fetchImpl(url, init);
    } catch (err) {
      throw new GwWikiError(`GV WiKi 请求失败：${err && err.message ? err.message : String(err)}`, { url, cause: err });
    } finally {
      lastRequestEnd = now();
    }
  }

  function browserHeaders({ referer = "", origin: originHeader = "" } = {}) {
    const headers = {
      "User-Agent": userAgent,
      Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8,application/signed-exchange;v=b3;q=0.7",
      "Accept-Language": "ja,en;q=0.8",
      "Upgrade-Insecure-Requests": "1",
      "sec-ch-ua": '"Google Chrome";v="131", "Chromium";v="131", "Not_A Brand";v="24"',
      "sec-ch-ua-mobile": "?0",
      "sec-ch-ua-platform": '"Windows"',
      "Sec-Fetch-Dest": "document",
      "Sec-Fetch-Mode": "navigate",
      "Sec-Fetch-Site": "none",
      "Sec-Fetch-User": "?1",
    };
    if (referer) {
      headers.Referer = referer;
      try {
        headers["Sec-Fetch-Site"] = new URL(referer).origin === origin ? "same-origin" : "cross-site";
      } catch {
        // keep none
      }
    }
    if (originHeader) headers.Origin = originHeader;
    return headers;
  }

  // 手动跟随重定向，逐跳收集 Set-Cookie，并避免跨域泄漏 Cookie/Origin。
  async function fetchFollowing(url, { method = "GET", headers = {}, body } = {}) {
    let currentUrl = new URL(url);
    let currentMethod = method.toUpperCase();
    let currentBody = body;
    const baseHeaders = { ...headers };
    for (let redirects = 0; ; redirects++) {
      const headersForHop = { ...baseHeaders };
      removeHeader(headersForHop, "cookie");
      const cookie = jar.header(currentUrl);
      if (cookie) headersForHop.Cookie = cookie;
      const init = { method: currentMethod, headers: headersForHop, redirect: "manual" };
      if (currentBody !== undefined) init.body = currentBody;
      const res = await pacedFetch(currentUrl.href, init);
      jar.store(res, currentUrl);
      if (!REDIRECT_STATUSES.has(res.status)) return { res, url: currentUrl.href };
      const location = headerValue(res.headers, "location");
      if (!location) return { res, url: currentUrl.href };
      if (redirects >= MAX_REDIRECTS) {
        try {
          await res.body?.cancel?.();
        } catch {
          // ignore
        }
        throw new GwWikiError("GV WiKi 重定向次数过多", { status: res.status, url: currentUrl.href });
      }
      let next;
      try {
        next = new URL(decodeEntities(location), currentUrl);
      } catch {
        throw new GwWikiError("GV WiKi 返回了无效的重定向地址", { status: res.status, url: currentUrl.href });
      }
      if (!/^https?:$/.test(next.protocol)) throw new GwWikiError("GV WiKi 重定向到不支持的协议", { status: res.status, url: currentUrl.href });
      try {
        await res.body?.cancel?.();
      } catch {
        // ignore
      }
      if (next.origin !== currentUrl.origin) {
        for (const name of TRACKING_HEADERS) removeHeader(baseHeaders, name);
      }
      if (res.status === 303 || ((res.status === 301 || res.status === 302) && currentMethod === "POST")) {
        currentMethod = "GET";
        currentBody = undefined;
        removeHeader(baseHeaders, "content-type");
        removeHeader(baseHeaders, "content-length");
        removeHeader(baseHeaders, "origin");
      }
      currentUrl = next;
    }
  }

  async function httpFailure(res, label, url) {
    let snippet = "";
    try {
      snippet = collapseText(stripTags(await res.text())).slice(0, 140);
    } catch {
      // ignore
    }
    return new GwWikiError(`GV WiKi ${label}失败：HTTP ${res.status}${snippet ? `（${snippet}）` : ""}`, { status: res.status, url });
  }

  function detailUrl(id) {
    return new URL(`video/${encodeURIComponent(id)}`, baseHref).href;
  }

  async function fetchDetailInternal(id, { referer = baseHref } = {}) {
    if (cache.has(id)) return cloneWork(cache.get(id));
    const url = detailUrl(id);
    const { res, url: finalUrl } = await fetchFollowing(url, { method: "GET", headers: browserHeaders({ referer }) });
    if (!res.ok) throw await httpFailure(res, "详情页请求", finalUrl);
    const html = await res.text();
    const work = parseDetailHtml(html, { externalId: id, sourceUrl: url, baseUrl: baseHref });
    if (!work.title) {
      throw new GwWikiError("GV WiKi 详情页未找到作品标题，页面结构可能变化或请求被拦截", { status: res.status, url: finalUrl });
    }
    cache.set(id, work);
    return cloneWork(work);
  }

  async function searchInternal(query, limit) {
    const searchUrl = new URL("search", baseHref).href;
    async function loadForm() {
      const { res, url } = await fetchFollowing(searchUrl, { method: "GET", headers: browserHeaders() });
      if (!res.ok) throw await httpFailure(res, "搜索页请求", url);
      const html = await res.text();
      const token = extractCsrfToken(html);
      if (!token && RATE_LIMIT_RE.test(html)) {
        throw new GwWikiError("GV WiKi 搜索次数达到站点上限，请稍后重试（已暂停跳过该来源，避免继续触发限制）", { url });
      }
      return { html, url, token };
    }
    const submit = (token, referer) => {
      const body = new URLSearchParams({ q: query, range: "vm", csrfmiddlewaretoken: token }).toString();
      const headers = {
        ...browserHeaders({ referer, origin }),
        "Content-Type": "application/x-www-form-urlencoded",
        "Cache-Control": "max-age=0",
        "Sec-Fetch-Mode": "navigate",
        "Sec-Fetch-User": "?1",
        "Sec-Fetch-Dest": "document",
      };
      return fetchFollowing(searchUrl, { method: "POST", headers, body });
    };

    let form = await loadForm();
    if (!form.token) throw new GwWikiError("GV WiKi 搜索页未包含 CSRF token，可能被拦截或页面结构变化", { url: form.url });
    let submitted = await submit(form.token, form.url);
    if (submitted.res.status === 403) {
      // CSRF cookie 过期或会话变化时，刷新表单一次再提交。
      try {
        await submitted.res.body?.cancel?.();
      } catch {
        // ignore
      }
      form = await loadForm();
      if (!form.token) throw new GwWikiError("GV WiKi 搜索页未包含 CSRF token，可能被拦截或页面结构变化", { url: form.url });
      submitted = await submit(form.token, form.url);
    }
    if (!submitted.res.ok) throw await httpFailure(submitted.res, "搜索提交", submitted.url);
    const resultHtml = await submitted.res.text();
    const cards = parseSearchCards(resultHtml, baseHref);
    if (!cards.length && RATE_LIMIT_RE.test(resultHtml)) {
      throw new GwWikiError("GV WiKi 搜索次数达到站点上限，请稍后重试（已暂停跳过该来源，避免继续触发限制）", { url: submitted.url });
    }
    if (!cards.length) return [];

    const qCode = queryCode(query);
    // 先在卡片层面按番号/标题相似度排序，再抓详情；这样减少详情预抓时不会漏掉最可能的候选。
    let orderedCards = cards;
    if (qCode) {
      const compactCode = compactText(qCode);
      const matched = cards.filter((card) => compactText(card.title).includes(compactCode));
      const rest = cards.filter((card) => !compactText(card.title).includes(compactCode));
      orderedCards = matched.length ? [...matched, ...rest] : cards;
    } else {
      const compactQuery = compactText(query);
      orderedCards = [...cards].sort(
        (a, b) => bigramDice(compactQuery, compactText(b.title)) - bigramDice(compactQuery, compactText(a.title)),
      );
    }
    const fetchCount = Math.min(orderedCards.length, MAX_RESULTS, Math.max(limit, MIN_DETAIL_FETCH));
    const scored = [];
    let lastError = null;
    let succeeded = 0;
    for (let i = 0; i < fetchCount; i++) {
      const card = orderedCards[i];
      let work;
      try {
        work = await fetchDetailInternal(card.externalId, { referer: submitted.url });
        succeeded += 1;
      } catch (err) {
        lastError = err;
        continue;
      }
      const score = relevanceScore(query, work);
      if (score > 0) {
        scored.push({ work, score, order: i });
        if (qCode && codeQueryMatchesWork(qCode, work)) break;
      }
    }
    if (!succeeded && lastError) throw lastError;
    scored.sort((a, b) => b.score - a.score || a.order - b.order);
    return scored.slice(0, limit).map((item) => cloneWork(item.work));
  }

  function supportsUrl(url) {
    try {
      const u = new URL(String(url));
      return /^https?:$/.test(u.protocol) && SUPPORTED_HOSTS.has(u.hostname.toLowerCase());
    } catch {
      return false;
    }
  }

  function resolveRef(ref) {
    let value = ref;
    if (value && typeof value === "object") value = value.sourceUrl || value.externalId || value.url || "";
    if (typeof value !== "string" || !value.trim()) throw new GwWikiError("GV WiKi 详情引用为空");
    value = value.trim();
    if (/^[a-z][a-z0-9+.-]*:/i.test(value) || value.includes("/")) {
      let u;
      try {
        u = new URL(value);
      } catch {
        throw new GwWikiError(`无效的 GV WiKi 详情 URL：${value}`);
      }
      if (!/^https?:$/.test(u.protocol) || !SUPPORTED_HOSTS.has(u.hostname.toLowerCase())) {
        throw new GwWikiError(`不是 GV WiKi 域名的详情 URL：${value}`);
      }
      const m = /^\/video\/([^/]+)\/?$/.exec(u.pathname);
      if (!m) throw new GwWikiError(`不是 GV WiKi 作品详情 URL：${value}`);
      let id;
      try {
        id = decodeURIComponent(m[1]);
      } catch {
        throw new GwWikiError(`无效的 GV WiKi 作品 ID：${value}`);
      }
      if (!ID_RE.test(id)) throw new GwWikiError(`无效的 GV WiKi 作品 ID：${value}`);
      return { id, sourceUrl: detailUrl(id) };
    }
    if (!ID_RE.test(value)) throw new GwWikiError(`无效的 GV WiKi 作品 ID：${value}`);
    return { id: value, sourceUrl: detailUrl(value) };
  }

  return {
    info,
    supportsUrl,
    async fetchDetail(ref) {
      const { id } = resolveRef(ref);
      return enqueue(() => fetchDetailInternal(id));
    },
    async search(query, { limit = 8 } = {}) {
      const q = typeof query === "string" ? query.replace(/\s+/g, " ").trim() : String(query ?? "").trim();
      if (!q) return [];
      const n = Number(limit);
      if (Number.isFinite(n) && n <= 0) return [];
      const max = Number.isFinite(n) ? Math.min(MAX_RESULTS, Math.max(1, Math.trunc(n))) : 8;
      return enqueue(() => searchInternal(q, max));
    },
  };
}
