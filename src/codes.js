// 作品编号归一、别名与查询变体。
//
// 目标不是“猜作品”，而是让同一部作品的不同写法在解析、检索和评分阶段
// 使用同一套键：
//   - 全半角、大小写、连字符/下划线/空格、销售载体后缀（_DVD/_BD/...）
//   - 数字补零（PDR19 / PDR019 / PDR-019）
//   - KO 已知番号别名（仅限元数据 raw.codes 明确列出的旧番号/新番号）
//   - GV WiKi 详情页 raw.codes 中同时列出的旧番号/新番号（如 ERS139 ↔ KERO140）

const SALES_SUFFIX_RE = /[_-](?:DVD|BLU-?RAY|BD|DL|DOWNLOAD|WEB|RENTAL)$/i;

// 已由 KO 官方搜索 / GV WiKi 元数据核对的前缀别名：
// - K 前缀为 KO 现行写法，BEA/KBEA、ERO/KERO 等去掉/补上 K 后数字不变。
// 注意：SUI/SUI 与 KSUI、KUR 与 KKUR 在官方目录中可能是不同商品线，不在此表内。
const MATCH_PREFIX_PAIRS = [
["KBEA", "BEA"],
  ["KERO", "ERO"],
  ["KBUM", "BUM"],
  ["KSF", "SF"],
  ["KRA", "RA"],
  ["KGS", "GS"],
  ["KJOK", "JOK"],
  ["BR", "BRV"],
  ["OND", "GVOND"],
  ["BYB", "BOYSBANK"],
  ["XIK", "GVXIK"],
  ["FRZ", "GVFRZ"],
  ["COB", "GVCOB"],
  ["OAV", "GVOAV"],
  // Achilles Matrix：官网 slug 用 AXVN（axvn155），Men's Rush / GVDB 同一作品写作 ACM-155。
  // 实测 001–155 逐号对应，仅前缀写法不同。
  ["ACM", "AXVN"],
];

// G@MES 官网的 GV- 系列。新增系列时只在这里登记；路由、搜索关键词和匹配键
// 会同时获得带 GV- 与省略 GV- 两种写法，不再需要逐个来源/番号打补丁。
export const GV_SERIES_PREFIXES = Object.freeze([
  "GVAI",
  "GVOAV",
  "GVOGP",
  "GVOGC",
  "GVOND",
  "GVNGM",
  "GVDSK",
  "GVRML",
  "GVCOBL",
  "GVHTP",
  "GVVRS",
  "GVGOK",
  "GVRMN",
  "GVVRD",
  "GVOGVN",
  "GVTHT",
  "GVFRZ",
  "GVDT",
  "GVXIK",
  "GVCOB",
]);

// KO 近年常见的 K 前缀写法。仅用于扩展“搜索关键词”，不用于直接把两个
// 不同编号判为同一作品（例如 SUI002 与 KSUI002 在官方目录中可同时存在）。
const SEARCH_PREFIX_ALIASES = {
  KBEA: ["BEA"],
  KERO: ["ERO"],
  KBUM: ["BUM"],
  KKUR: ["KUR"],
  KSUI: ["SUI"],
  KSF: ["SF"],
  KGS: ["GS"],
  KRA: ["RA"],
  KJOK: ["JOK"],
};

// 个别系列使用 4 位数字编号（CAPY / カピバラワークス 的 KPP-0344、KPP-1023 等）。
const PREFIX_PAD_WIDTH = {
  KPP: 4,
};
for (const [k, list] of Object.entries(SEARCH_PREFIX_ALIASES)) {
  for (const base of list) {
    if (!SEARCH_PREFIX_ALIASES[base]) SEARCH_PREFIX_ALIASES[base] = [];
    if (!SEARCH_PREFIX_ALIASES[base].includes(k)) SEARCH_PREFIX_ALIASES[base].push(k);
  }
}

function fromSearchPrefixAliases(prefix) {
  return SEARCH_PREFIX_ALIASES[prefix] || [];
}

export function cleanCode(raw) {
  let value = String(raw ?? "").normalize("NFKC").trim();
  value = value.replace(/^[\s[【「『(（]+|[\s\]】」』)）]+$/g, "").trim();
  value = value.replace(/[\s\u3000]+/g, "");
  value = stripSalesSuffix(value);
  return value.toUpperCase();
}

/**
 * 去掉编号末尾的销售介质后缀（_DVD / _DL / _BD / _WEB / _RENTAL …）。
 * Men's Rush 的商品 ID 是 ACM-022_DL、KO-SHOP 的番号是 KKE0022_DVD，
 * 展示、入库与比较时都只保留 ACM-022 / KKE0022 本体。
 */
export function stripSalesSuffix(value) {
  let out = String(value ?? "");
  let previous;
  do {
    previous = out;
    out = out.replace(SALES_SUFFIX_RE, "");
  } while (out !== previous);
  return out;
}

/**
 * 拆出编号的字母前缀、数字、可选版本字母。
 * 例：PDR-019 → { prefix:"PDR", digits:"019", number:19, suffix:"", padded:"019" }
 */
export function codeParts(raw) {
  const cleaned = cleanCode(raw);
  const rawNormalized = String(raw ?? "").normalize("NFKC").trim();
  let normalized = cleaned;
  // 不能先用 cleanCode 去掉末尾右括号，否则 JUSTICE18(5th) 会丢失 ")"。
  const titleOrdinal = /^(JUSTICE|GUILTY)[-_]?(\d{1,3})\((\d{1,2})(ST|ND|RD|TH)\)([A-Z]*)$/i.exec(rawNormalized);
  if (titleOrdinal) {
    // JUSTICE18(5th) → JUSTICE5TH18
    normalized = `${titleOrdinal[1]}${titleOrdinal[3]}${titleOrdinal[4]}${titleOrdinal[2]}${titleOrdinal[5] || ""}`.toUpperCase();
  }
  const compact = normalized.replace(/[^A-Z0-9]/g, "");
  if (!compact) return null;
  const str8boys = /^(STR8BOYS)(\d{1,5})([A-Z]*)$/.exec(compact);
  if (str8boys) {
    const digits = str8boys[2];
    const number = Number.parseInt(digits, 10);
    return {
      prefix: str8boys[1],
      digits,
      number,
      suffix: str8boys[3],
      padded: digits.length >= 3 ? digits : String(number).padStart(3, "0"),
      compact,
    };
  }
  // JUSTICE / GUILTY 的新式番号把「第几弹」夹在系列名和作品号之间：
  // JUSTICE18(5th) / JUSTICE5TH18、GUILTY06(4th) / GUILTY4TH06。
  const ordinal = /^(JUSTICE|GUILTY)(\d{1,2})(ST|ND|RD|TH)(\d{1,3})([A-Z]*)$/.exec(compact);
  if (ordinal) {
    const prefix = ordinal[1];
    const digits = ordinal[4];
    const number = Number.parseInt(digits, 10);
    const ordinalPart = `${ordinal[2]}${ordinal[3]}`;
    const tail = ordinal[5] || "";
    const padded = digits.length >= 2 ? digits : String(number).padStart(2, "0");
    return {
      prefix,
      digits,
      number,
      suffix: `${ordinalPart}${tail}`,
      padded,
      compact,
      ordinal: ordinalPart,
      tail,
    };
  }
  const match = /^([A-Z]+?)(\d+)([A-Z]*)$/.exec(compact);
  if (!match) return { prefix: compact, digits: "", number: null, suffix: "", padded: "", compact };
  const prefix = match[1];
  const digits = match[2];
  const suffix = match[3];
  const number = Number.parseInt(digits, 10);
  const plain = String(number);
  const width = PREFIX_PAD_WIDTH[prefix] || 3;
  const padded = digits.length >= width ? digits : plain.padStart(width, "0");
  return { prefix, digits, number, suffix, padded, compact };
}

function keyFor(prefix, number, suffix = "") {
  return `${prefix}#${number}#${suffix}`;
}

function matchPrefixes(prefix) {
  const out = new Set([prefix]);
  for (const [left, right] of MATCH_PREFIX_PAIRS) {
    if (prefix === left) out.add(right);
    else if (prefix === right) out.add(left);
  }
  for (const gvPrefix of GV_SERIES_PREFIXES) {
    const barePrefix = gvPrefix.slice(2);
    if (prefix === gvPrefix) out.add(barePrefix);
    else if (prefix === barePrefix) out.add(gvPrefix);
  }
  return out;
}

/**
 * 用于“是否同一编号”的键集合。同一编号的补零/分隔符差异会得到相同键；
 * 别名只在来源元数据的 raw.codes 明确列出时生效（例如 PDR37 与 KPAN038 实际配对）。
 */
export function codeMatchKeys(raw) {
  const parts = codeParts(raw);
  if (!parts || parts.number === null || !parts.prefix) return [];
  const keys = [];
  for (const prefix of matchPrefixes(parts.prefix)) {
    keys.push(keyFor(prefix, parts.number, parts.suffix));
    // 允许文件名只写 JUSTICE18 / GUILTY06（不带第几弹）时仍能归到同号新式番号。
    if (parts.ordinal && (prefix === "JUSTICE" || prefix === "GUILTY")) {
      keys.push(keyFor(prefix, parts.number, parts.tail || ""));
    }
  }
  return keys;
}

/** 一个作品（含 raw.codes 多编号）的全部匹配键。 */
export function workCodeKeys(work) {
  const codes = [];
  const add = (value) => {
    const code = cleanCode(value);
    if (code && code !== "-" && !codes.some((x) => x.raw === code)) codes.push({ raw: code });
  };
  if (work && typeof work === "object") {
    add(work.code);
    if (Array.isArray(work.raw?.codes)) work.raw.codes.forEach(add);
    if (Array.isArray(work.codes)) work.codes.forEach(add);
  }
  const keys = new Set();
  for (const item of codes) for (const key of codeMatchKeys(item.raw)) keys.add(key);
  return { codes: codes.map((x) => x.raw), keys };
}

export function codesEquivalent(left, right) {
  const a = codeMatchKeys(left);
  if (!a.length) return false;
  const b = new Set(codeMatchKeys(right));
  return a.some((key) => b.has(key));
}

/**
 * 返回编号及其已知同系列前缀别名，保留原编号的分隔符/数字位数。
 * 例：BEA398 → ["BEA398", "KBEA398"]。
 */
export function codeAliasStrings(raw) {
  const cleaned = cleanCode(raw);
  if (!cleaned) return [];
  const parts = codeParts(cleaned);
  if (!parts || parts.number === null || !parts.prefix || parts.ordinal) return [cleaned];
  const prefixes = [...matchPrefixes(parts.prefix)];
  if (prefixes.length <= 1) return [cleaned];
  const separator = /^[A-Z]+([-_])/.exec(cleaned)?.[1] || "";
  const out = [];
  for (const prefix of prefixes) {
    const value = `${prefix}${separator}${parts.digits}${parts.suffix}`;
    if (value && !out.includes(value)) out.push(value);
  }
  if (!out.includes(cleaned)) out.push(cleaned);
  return out;
}

/** 文件编号与候选作品（含 raw.codes 旧/新番号）是否匹配。 */
export function codeMatchesWork(code, work) {
  const fileKeys = codeMatchKeys(code);
  if (!fileKeys.length) return false;
  const { keys: workKeys } = workCodeKeys(work);
  return fileKeys.some((key) => workKeys.has(key));
}

/**
 * 用于请求来源站的关键词变体。保持顺序、去重；只改变编号写法，不改变作品语义。
 * 例：BEA-398 → BEA398, KBEA398, BEA-398, KBEA-398
 */
export function codeQueryVariants(raw) {
  const cleaned = cleanCode(raw);
  const parts = codeParts(raw);
  if (!parts || parts.number === null) return cleaned ? [cleaned] : [];
  const out = [];
  const add = (value) => {
    if (value && !out.includes(value)) out.push(value);
  };
  if (parts.ordinal) {
    const n = String(parts.number);
    const paddedNumber = parts.padded;
    const ord = parts.ordinal;
    const tail = parts.tail || "";
    const lowerOrd = ord.toLowerCase();
    // 官方归一写法 + WordPress 标题写法 + 简写。
    add(`${parts.prefix}${ord}${paddedNumber}${tail}`);
    add(`${parts.prefix}${ord}${n}${tail}`);
    add(`${parts.prefix}${paddedNumber}(${lowerOrd})${tail}`);
    add(`${parts.prefix}${n}(${lowerOrd})${tail}`);
    add(`${parts.prefix}${paddedNumber}${tail}`);
    add(`${parts.prefix}${n}${tail}`);
    return out;
  }
  const prefixes = new Set([parts.prefix]);
  for (const p of matchPrefixes(parts.prefix)) prefixes.add(p);
  for (const p of fromSearchPrefixAliases(parts.prefix)) prefixes.add(p);
  const separator = /^[A-Z]+([-_])/.exec(cleaned)?.[1] || "";
  for (const prefix of prefixes) {
    add(`${prefix}${parts.padded}${parts.suffix}`);
    add(`${prefix}${String(parts.number)}${parts.suffix}`);
  }
  if (parts.prefix === "FC" && parts.digits) {
    add(`FC-${parts.digits}${parts.suffix}`);
  }
if (separator) {
  for (const prefix of prefixes) {
    add(`${prefix}${separator}${parts.padded}${parts.suffix}`);
    add(`${prefix}${separator}${String(parts.number)}${parts.suffix}`);
  }
}
  // CO-ME00038 这类字母段之间的连字符通常是编号本体，优先保留原始写法；
  // PDR-019 这类“前缀-数字”的连字符则放在补零/紧凑写法之后作兜底。
  if (/^[A-Z]+[-_][A-Z]+/.test(cleaned)) out.unshift(cleaned);
  add(cleaned);
  return out;
}

/**
 * 仅在“所有常规写法都查不到”时使用的连字符兜底写法。
 * 来源站的检索索引有的按带连字符的官方写法建立（如 GV WiKi 的 KPP-0622），
 * 但同一来源的其他作品又可能按紧凑写法命中，因此不能把所有带连字符变体
 * 都放进主查询列表，避免无谓放大请求。
 */
export function codeHyphenVariants(raw) {
  const parts = codeParts(raw);
  if (!parts || parts.number === null || parts.ordinal) return [];
  const prefixes = new Set([parts.prefix]);
  for (const prefix of matchPrefixes(parts.prefix)) prefixes.add(prefix);
  for (const prefix of fromSearchPrefixAliases(parts.prefix)) prefixes.add(prefix);
  const out = [];
  const add = (value) => {
    if (value && !out.includes(value)) out.push(value);
  };
  for (const prefix of prefixes) {
    add(`${prefix}-${parts.padded}${parts.suffix}`);
    add(`${prefix}-${String(parts.number)}${parts.suffix}`);
    if (/^GV[A-Z]{2,}$/.test(prefix)) {
      add(`GV-${prefix.slice(2)}${parts.padded}${parts.suffix}`);
      add(`GV-${prefix.slice(2)}${String(parts.number)}${parts.suffix}`);
    }
  }
  return out;
}

/** 路由用：返回该编号可能归属的全部字母前缀（标准前缀、别名、K 前缀变体）。 */
export function codePrefixVariants(raw) {
  let cleaned = cleanCode(raw);
  if (!cleaned) {
    // 对 CO-ME00038 这类内部带连字符的编号，先用去掉销售后缀的原串尝试拆解。
    cleaned = String(raw ?? "").normalize("NFKC").trim().toUpperCase();
  }
  const source = cleaned.replace(/[_-](?:DVD|BD|BLU-?RAY|DL|DOWNLOAD|WEB|RENTAL)$/i, "");
  const parts = codeParts(source);
  if (!parts || !parts.prefix) return [];
  const out = new Set([parts.prefix]);
  for (const p of matchPrefixes(parts.prefix)) out.add(p);
  for (const p of fromSearchPrefixAliases(parts.prefix)) out.add(p);
  // 反向：若路由前缀是 K+ 当前前缀（例如 KBEA），而原前缀 BEA 未出现在别名表，也一并补齐。
  for (const p of [...out]) {
    for (const [k, bases] of Object.entries(SEARCH_PREFIX_ALIASES)) {
      if (bases.includes(p) || k === p) out.add(k);
    }
  }
  return [...out];
}

export function isCodeLike(raw) {
  const text = String(raw ?? "").normalize("NFKC").trim();
  // 含空格的英文标题（如 "Sperm Violence 10"）不是番号；否则会被误判成
  // SPERMVIOLENCE 前缀 + 10，导致标题权重下降、搜索条数被压低。
  if (!text) return false;
  if (/\s/.test(text)) {
    const tokens = text.split(/\s+/);
    const firstHasDigit = /\d/.test(tokens[0]);
    const spacedCode =
      tokens.length === 2 && /^[A-Z]{2,10}$/.test(tokens[0]) && /^\d{1,8}[A-Za-z]?$/.test(tokens[1]);
    // 保留 "Kbea312 1500K"（番号 + 码率噪声）与 "KUR 137" 这类输入。
    if (!firstHasDigit && !spacedCode) return false;
  }
  const parts = codeParts(raw);
  if (!parts || parts.number === null) return false;
  // 至少 2 位字母前缀，避免把 1080p、2024 等当编号。
  return /^[A-Z]{2,}$/.test(parts.prefix);
}
