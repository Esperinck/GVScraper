import { parsePartInfo, stripPartMarkers } from "./parts.js";

const NOISE_WORDS = [
  "2160p",
  "1440p",
  "1080p",
  "1080i",
  "720p",
  "576p",
  "480p",
  "4k",
  "8k",
  "uhd",
  "fhd",
  "hd",
  "sd",
  "x264",
  "x265",
  "h264",
  "h265",
  "h.264",
  "h.265",
  "hevc",
  "avc",
  "aac",
  "ac3",
  "dts",
  "10bit",
  "8bit",
  "60fps",
  "30fps",
  "hdr",
  "web",
  "webdl",
  "web-dl",
  "webrip",
  "download",
  "rental",
  "dvd",
  "bd",
  "dl",
  "bluray",
  "bdrip",
  "dvdrip",
  "remux",
  "mp4",
  "mkv",
  "avi",
  "wmv",
  "mov",
  "中文字幕",
  "中字",
  "字幕",
  "双语字幕",
  "简繁字幕",
  "无码",
  "有码",
  "无修正",
  "破解",
  "高清",
  "超清",
  "蓝光",
  "原盘",
  "全集",
  "合集",
  "完整版",
  "未删减",
  "mix",
  "优秀",
];

const NOISE_SET = new Set(NOISE_WORDS.map((word) => word.toLowerCase()));
const NOISE_RE = new RegExp(
  `(?:^|[\\s._\\-\\[\\]()【】{}])(?:${NOISE_WORDS.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})(?=$|[\\s._\\-\\[\\]()【】{}])`,
  "gi",
);
const BITRATE_NOISE_RE = /(?:^|[\s._\-[\]()【】{}])\d{3,4}\s*(?:k|kbps)(?=$|[\s._\-[\]()【】{}])/gi;

// 编号候选：2~10 位字母 + 可选 -XX 段 + 1~8 位数字 + 可选字母后缀。
// 例如 KG532、KRA081、HUNK-0123、CO-ME00038、COCODV546、FC-1901404。
// TRANCE VIDEO / TRANCE MARKET 的作品编号多两段数字（TR-11-0032-01、TP-01-0011-00），
// 需单独列出，否则只会截到 TR-11 这种两段写法。
const TRANCE_CODE_BODY = "(?:TR|TM|TO|TX|TP)[-_]\\d{2}[-_]\\d{4}[-_]\\d{2}[A-Za-z]?";
const CODE_BODY = `(?:${TRANCE_CODE_BODY}|(?:STR8[ _-]?BOYS|[A-Za-z]{2,10}(?:[-_][A-Za-z]{1,6})?)[_-]?\\d{1,8}[A-Za-z]?)`;
const CODE_ONLY_RE = new RegExp(`^(?:${CODE_BODY})(?:[_-]?(?:DVD|BD|WEB))?$`, "i");
const CODE_BRACKET_RE = new RegExp(`^[\\s\\[【(]*(${CODE_BODY})(?:[_-]?(?:DVD|BD|WEB))?[\\s\\]】)]*$`, "i");
// 番号后可能紧接日文标题（例如 KKE0017職ハメ...），Unicode 非 ASCII 字符也视为边界。
const CODE_AFTER_BOUNDARY = "(?=[\\s._\\-\\[\\]()【】]|$|[^\\x00-\\x7f])";
const CODE_LEADING_RE = new RegExp(`^(${CODE_BODY})${CODE_AFTER_BOUNDARY}`, "i");
const CODE_GLOBAL_RE = new RegExp(`(?:^|[\\s._\\-\\[\\]()【】])(${CODE_BODY})${CODE_AFTER_BOUNDARY}`, "gi");

const KNOWN_NOT_CODES = new Set([
  "av1",
  "mp3",
  "mp4",
  "aac2",
  "ac35",
  "dd51",
  "dts5",
  "dts7",
  "cd1",
  "cd2",
  "part1",
  "part2",
  "part3",
  "vol1",
  "vol2",
  "vol10",
  "hdr10",
  "sdr10",
  "xvid",
  "divx",
  "fps60",
  "fps30",
  "uhd60",
]);

function unescapeBasic(input) {
  return String(input || "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#0*39;|&apos;/gi, "'");
}

export function cleanText(input) {
  return unescapeBasic(input)
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, " ")
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t\u00A0\u3000]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function normalizeCode(raw) {
  let code = String(raw || "").normalize("NFKC").trim();
  code = code.replace(/^[\s[【(]+|[\s\]】)]+$/g, "");
  code = code.replace(/[_-]?(?:DVD|BD|WEB)$/i, "");
  code = code.replace(/\s+/g, "").toUpperCase();
  return code;
}

export function canonicalCode(raw) {
  return normalizeCode(raw).replace(/[^A-Z0-9]/g, "");
}

function acceptableCode(raw) {
  const code = normalizeCode(raw);
  if (!code) return false;
  const lower = code.toLowerCase();
  if (NOISE_SET.has(lower) || KNOWN_NOT_CODES.has(lower)) return false;
  // 「Climax1 Bst144」这类文件名把分部序号写成 Climax1，不能当成番号吃掉真正的 BST144。
  if (/^(?:climax|scene|clip|file|part|disc|disk|cd|vol|ep)\d{1,2}$/.test(lower)) return false;
  if (/^(?:19|20)\d{2}$/.test(code)) return false;
  if (/^\d+$/.test(code)) return false;
  return CODE_ONLY_RE.test(code);
}

function bracketTokens(text) {
  const tokens = [];
  const re = /\[([^\]]+)\]|【([^】]+)】|【([^】]+)】/g;
  let match;
  while ((match = re.exec(text))) {
    tokens.push({ raw: match[0], inner: (match[1] || match[2] || match[3] || "").trim(), index: match.index });
  }
  return tokens;
}

function decodeStem(filename) {
  let stem = String(filename || "").normalize("NFKC");
  stem = stem.replace(/\.(?:mp4|mkv|avi|wmv|mov|m4v|ts|flv|rmvb|webm|mpg|mpeg)$/i, "");
  return cleanText(stem);
}

function isNoiseToken(token) {
  const normalized = token.normalize("NFKC").trim();
  const lower = normalized.toLowerCase();
  if (!normalized) return true;
  if (NOISE_SET.has(lower)) return true;
  if (/^(?:www\.|https?:|@)/i.test(normalized)) return true;
  if (/^[\d\s._\-]+$/.test(normalized)) return true;
  if (/^\d{3,4}\s*(?:k|kbps)$/i.test(normalized)) return true;
  if (/(?:字幕|字幕组|压制|发布|资源|官网|下载|出品|汉化|翻译|精选|整理|收藏)/.test(normalized)) return true;
  if (/^(?:fhd|hd|sd|uhd|4k|8k|x264|x265|h264|h265|hevc|avc|aac|dts|ddp?|flac|mp3|10bit|8bit|hdr|drm|uncut|uncensored|censored|raw|sub|subs|chs|cht|gb|big5|jpn|jap|eng|multi|dual|proper|repack|internal|limited|complete|batch|part\d*|cd\d+|disc\d+)$/i.test(normalized)) return true;
  return false;
}

function extractActors(stem, codeTokenRaws = []) {
  const actors = [];
  for (const token of bracketTokens(stem)) {
    if (codeTokenRaws.includes(token.raw)) continue;
    if (CODE_BRACKET_RE.test(token.inner)) continue;
    if (isNoiseToken(token.inner)) continue;
    for (const part of token.inner.split(/\s*(?:,|、|，|\/|&|＆|×|\+)\s*/)) {
      const name = part.trim().replace(/^[\s\-–—:：]+|[\s\-–—:：]+$/g, "");
      if (!name || name.length > 28 || isNoiseToken(name)) continue;
      if (CODE_BRACKET_RE.test(name)) continue;
      if (/^[A-Za-z0-9._\- ]+$/.test(name) && name.length <= 5) continue;
      if (!actors.includes(name)) actors.push(name);
    }
  }
  return actors.slice(0, 12);
}

function stripForTitle(stem, codeRaw) {
  let title = stem;
  if (codeRaw) {
    const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    title = title.replace(new RegExp(`^[\\s\\[【(]*${escape(codeRaw)}[\\s\\]】)]*(?:[_-]?(?:DVD|BD|WEB))?[\\s._\\-–—:：]*`, "i"), "");
    title = title.replace(new RegExp(`(?:^|\\s)[\\[【(]\\s*${escape(codeRaw)}\\s*[\\]】)]\\s*`, "gi"), " ");
  }
  // 方括号中常见的发布标签/质量标签（如【精选】【优秀】【1080p】）不是标题。
  title = title.replace(/\[([^\]]*)\]|【([^】]*)】|\(([^)]*)\)/g, (whole, square, black, paren) => {
    const inner = String(square ?? black ?? paren ?? "").trim();
    return inner && isNoiseToken(inner) ? " " : whole;
  });
  title = title.replace(NOISE_RE, " ");
  title = title.replace(BITRATE_NOISE_RE, " ");
  // 去除噪声词后可能留下孤立的右括号（如 "[1080p]" → "]"）。
  title = title.replace(/\s+[\]】)]/g, " ");
  title = title.replace(/[\[【(]\s*[\]】)]/g, " ");
  if (codeRaw) {
    // 发布组前缀（如【Mix】）或括号清理后，番号可能落在标题中间，再按词边界移除一次。
    const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    title = title.replace(new RegExp(`(^|[\\s._\\-\\[\\]()【】:：])${escape(codeRaw)}(?=$|[\\s._\\-\\[\\]()【】:：]|[^\\x00-\\x7f])`, "gi"), " ");
  }
  title = title.replace(/[._]+/g, " ");
  title = title.replace(/^[\s._\-–—:：|]+/, "").replace(/[\s._|]+$/, "");
  title = cleanText(title);
  if (!title) {
    title = cleanText(stem.replace(/\[[^\]]*\]|【[^】]*】/g, " ").replace(/[._]+/g, " "));
    title = cleanText(title.replace(NOISE_RE, " ").replace(/[._]+/g, " "));
  }
  if (title.length > 240) title = title.slice(0, 240).trim();
  return title;
}

/** 供检索/评分使用的标题清理：可处理旧数据库中带【Mix】、番号等前缀的已解析标题。 */
export function cleanSearchTitle(rawTitle, code = "") {
  const raw = stripPartMarkers(String(rawTitle || "").normalize("NFKC").trim());
  if (!raw) return "";
  return stripForTitle(raw, String(code || "").normalize("NFKC").trim());
}

const PROMOTIONAL_TITLE_TAG_RE =
  /(?:full[\s._-]*hd|fhd|uhd|4k|8k|高画質|高清|独占(?:配信|公開|販売)?|配信限定|先行(?:配信|公開)?|新着|新作|期間限定|数量限定|特典|セール|見放題|無料|保存版|永久保存版|完全版)/i;

/**
 * 去除标题方括号中的宣传/画质标签（【...Full HD】、【配信限定】等）。
 * 仅用于重命名与文件夹模板的 {title}，不改写作品元数据/NFO 标题。
 */
export function stripPromotionalTitleTags(title) {
  const raw = String(title ?? "").normalize("NFKC").trim();
  if (!raw) return "";
  const cleaned = raw
    .replace(/【([^】]*)】|\[([^\]]*)\]|\(([^)]*)\)/g, (whole, square, black, paren) => {
      const inner = String(square ?? black ?? paren ?? "").trim();
      return inner && PROMOTIONAL_TITLE_TAG_RE.test(inner) ? " " : whole;
    })
    .replace(/\s+/g, " ")
    .trim();
  return cleaned || raw;
}

/**
 * 解析媒体文件名，提取编号、标题与方括号中的演员候选。
 * @param {string} filename 文件名（可含扩展名）
 */
export function parseFilename(filename) {
  const decodedStem = decodeStem(filename);
  const partInfo = parsePartInfo(decodedStem) || null;
  const stem = partInfo ? stripPartMarkers(decodedStem) : decodedStem;
  const candidates = [];
  const codeTokenRaws = [];

  // JUSTICE / GUILTY：标题式写法 JUSTICE18(5th)、连写 JUSTICE5TH18、旧式 JUSTICE5th02。
  // 文件名解析阶段直接归一成官方番号（JUSTICE5TH18），避免把 (5th) 误留成标题。
  const titleStyle = /(?:^|[\s[【(])((?:JUSTICE|GUILTY)[-_]?\d{1,3})\s*[\(（]\s*(\d{1,2})(ST|ND|RD|TH)\s*[\)）]/i.exec(stem);
  if (titleStyle) {
    const base = titleStyle[1].replace(/[-_]/g, "").toUpperCase();
    const baseParts = /^(JUSTICE|GUILTY)(\d{1,3})$/.exec(base);
    if (baseParts) {
      const code = `${baseParts[1]}${titleStyle[2]}${titleStyle[3]}${baseParts[2].padStart(2, "0")}`.toUpperCase();
      const raw = titleStyle[0].replace(/^[\s[【(]+/, "").trim();
      const parsed = {
        code,
        title: stripForTitle(stem, raw).replace(/^[\s\]】)]+/, ""),
        actors: extractActors(stem, codeTokenRaws),
      };
      return partInfo ? { ...parsed, part: partInfo } : parsed;
    }
  }
  const joinedStyle = /(?:^|[\s[【(])((?:JUSTICE|GUILTY)[-_]?\d{1,2}[-_]?(?:ST|ND|RD|TH)[-_]?\d{1,3})/i.exec(stem);
  if (joinedStyle) {
    const raw = joinedStyle[1];
    const normalized = raw.replace(/[-_]/g, "").toUpperCase();
    const joinedParts = /^(JUSTICE|GUILTY)(\d{1,2})(ST|ND|RD|TH)(\d{1,3})$/.exec(normalized);
    if (joinedParts) {
      const parsed = {
        code: `${joinedParts[1]}${joinedParts[2]}${joinedParts[3]}${joinedParts[4].padStart(2, "0")}`,
        title: stripForTitle(stem, raw).replace(/^[\s\]】)]+/, ""),
        actors: extractActors(stem, codeTokenRaws),
      };
      return partInfo ? { ...parsed, part: partInfo } : parsed;
    }
  }

  for (const token of bracketTokens(stem)) {
    if (CODE_BRACKET_RE.test(token.inner) && acceptableCode(token.inner)) {
      candidates.push({ raw: token.inner.replace(/[_-]?(?:DVD|BD|WEB)$/i, ""), priority: 3 });
      codeTokenRaws.push(token.raw);
    }
  }

  const leading = stem.match(CODE_LEADING_RE);
  if (leading && acceptableCode(leading[1])) candidates.push({ raw: leading[1], priority: 2 });

  if (!candidates.length) {
    for (const match of stem.matchAll(CODE_GLOBAL_RE)) {
      if (acceptableCode(match[1])) {
        candidates.push({ raw: match[1], priority: 1 });
        break;
      }
    }
  }
  candidates.sort((a, b) => b.priority - a.priority || stem.indexOf(a.raw) - stem.indexOf(b.raw));
  const chosen = candidates[0]?.raw || "";
  const parsedCode = chosen ? normalizeCode(chosen) : "";
  const title = stripForTitle(stem, chosen);
  const actors = extractActors(stem, codeTokenRaws);
  // 少数早期 COAT WEST 系列文件只写系列名+集数，没有印刷番号。
  // 这类固定系列标题可直接补出可检索的官方番号（BACK SNIPER 013 = COAT1467）。
  const seriesCode = parsedCode || (() => {
    const match = /^BACK SNIPER\s+0*(\d{1,2})(?:\b|$)/i.exec(title);
    if (!match) return "";
    const map = { 12: "COAT1412", 13: "COAT1467", 14: "COAT1572" };
    return map[Number(match[1])] || "";
  })();
  const parsed = { code: seriesCode, title, actors };
  return partInfo ? { ...parsed, part: partInfo } : parsed;
}

export function hiraganaToKatakana(text) {
  let out = "";
  for (const ch of String(text || "")) {
    const code = ch.codePointAt(0);
    out += code >= 0x3041 && code <= 0x3096 ? String.fromCodePoint(code + 0x60) : ch;
  }
  return out;
}

/** 标题比较归一化：NFKC、平假名转片假名、小写，去除标点/符号/空白。 */
const ROMAN_NUMERAL_RE = /^M{0,4}(CM|CD|D?C{0,3})(XC|XL|L?X{0,3})(IX|IV|V?I{0,3})$/;
const ROMAN_VALUES = { I: 1, V: 5, X: 10, L: 50, C: 100, D: 500, M: 1000 };
const KANJI_DIGITS = new Map([
  ["〇", 0], ["零", 0],
  ["一", 1], ["壱", 1], ["壹", 1],
  ["二", 2], ["弐", 2], ["貳", 2], ["贰", 2], ["两", 2], ["兩", 2],
  ["三", 3], ["参", 3], ["參", 3], ["叁", 3],
  ["四", 4], ["肆", 4],
  ["五", 5], ["伍", 5],
  ["六", 6], ["陸", 6], ["陆", 6],
  ["七", 7], ["漆", 7], ["柒", 7],
  ["八", 8], ["捌", 8],
  ["九", 9], ["玖", 9],
]);
const KANJI_SMALL_UNITS = new Map([
  ["十", 10], ["拾", 10],
  ["百", 100], ["佰", 100],
  ["千", 1000], ["仟", 1000],
]);
const KANJI_LARGE_UNITS = new Map([
  ["万", 10000], ["萬", 10000],
  ["亿", 100000000], ["億", 100000000],
  ["兆", 1000000000000],
]);
const KANJI_NUMERAL_CHARS = [...KANJI_DIGITS.keys(), ...KANJI_SMALL_UNITS.keys(), ...KANJI_LARGE_UNITS.keys()].join("");
const KANJI_NUMERAL_RE = new RegExp(`[${KANJI_NUMERAL_CHARS}]+`, "g");
const ROMAN_TOKEN_SKIP = new Set(["MIX", "CD", "CM", "MC", "DC", "MD", "DM", "DIVX", "XVID"]);
// 常见英日标题写法对应：用于候选匹配归一以及生成标题检索变体。
const TITLE_ALIAS_PAIRS = [
  ["scoop", "スクープ"],
  ["sperm violence", "スペルマバイオレンス"],
  // KO DEEP 的「猥褻カメラ」系列：海外/英文片名常写作 Obscene Camera。
  ["obscene camera", "猥褻カメラ"],
];

function romanToArabic(token) {
  let total = 0;
  for (let i = 0; i < token.length; i += 1) {
    const value = ROMAN_VALUES[token[i]] || 0;
    const next = ROMAN_VALUES[token[i + 1]] || 0;
    total += value < next ? -value : value;
  }
  return total;
}

const ROMAN_TABLE = [
  [1000, "M"], [900, "CM"], [500, "D"], [400, "CD"],
  [100, "C"], [90, "XC"], [50, "L"], [40, "XL"],
  [10, "X"], [9, "IX"], [5, "V"], [4, "IV"], [1, "I"],
];

function toRomanNumeral(number) {
  let value = Number(number);
  if (!Number.isInteger(value) || value <= 0 || value > 3999) return String(number);
  let out = "";
  for (const [unit, symbol] of ROMAN_TABLE) {
    while (value >= unit) {
      out += symbol;
      value -= unit;
    }
  }
  return out;
}

function toKanjiNumeral(number) {
  const value = Number(number);
  if (!Number.isInteger(value) || value <= 0 || value > 9999) return String(number);
  const digits = ["〇", "一", "二", "三", "四", "五", "六", "七", "八", "九"];
  const units = [[1000, "千"], [100, "百"], [10, "十"], [1, ""]];
  let rest = value;
  let out = "";
  for (const [unit, symbol] of units) {
    const digit = Math.floor(rest / unit);
    rest %= unit;
    if (!digit) continue;
    if (unit >= 10 && digit === 1) out += symbol;
    else out += digits[digit] + symbol;
  }
  return out || "〇";
}

function kanjiNumeralToArabic(run) {
  const chars = [...run];
  if (!chars.some((ch) => KANJI_SMALL_UNITS.has(ch) || KANJI_LARGE_UNITS.has(ch))) {
    // 没有位级单位时按逐位数字拼写处理（如 二〇二四 → 2024）。
    return chars.map((ch) => (KANJI_DIGITS.has(ch) ? String(KANJI_DIGITS.get(ch)) : ch)).join("");
  }
  let total = 0;
  let section = 0;
  let number = 0;
  for (const ch of chars) {
    if (KANJI_DIGITS.has(ch)) {
      number = KANJI_DIGITS.get(ch);
      continue;
    }
    const small = KANJI_SMALL_UNITS.get(ch);
    if (small) {
      section += (number || 1) * small;
      number = 0;
      continue;
    }
    const large = KANJI_LARGE_UNITS.get(ch);
    if (large) {
      section += number;
      total += (section || 1) * large;
      section = 0;
      number = 0;
    }
  }
  return String(total + section + number);
}

/** 把标题中的罗马数字、日语/汉字数字统一成阿拉伯数字，供系列卷号比对。 */
export function normalizeNumeralsForCompare(text) {
  return String(text ?? "")
    .replace(/\b[IVXLCDM]+\b/gi, (token) => {
      const upper = token.toUpperCase();
      if (ROMAN_TOKEN_SKIP.has(upper)) return token;
      if (upper.length === 1 && !["I", "V", "X"].includes(upper)) return token;
      if (!ROMAN_NUMERAL_RE.test(upper)) return token;
      const value = romanToArabic(upper);
      return value > 0 ? String(value) : token;
    })
    .replace(KANJI_NUMERAL_RE, (run) => kanjiNumeralToArabic(run));
}

export function normalizeTitleForCompare(title) {
  let text = String(title || "").normalize("NFKC").trim();
  for (const [latin, japanese] of TITLE_ALIAS_PAIRS) text = text.split(japanese).join(latin);
  for (let i = 0; i < 3; i += 1) {
    const next = text.replace(/^\s*(?:【[^】]*】|\[[^\]]*\]|\([^)]*\))\s*/, "");
    if (!next || next === text) break;
    text = next;
  }
  // 去掉结尾用破折号包住的副标题（例如「生撮り 10 -欲情少年密撮-」）。
  // 需要放在 stripPartMarkers 之前：后者会先把首尾破折号清理掉。
  const subtitleMatch = /^(.*?)\s*[-–—]([^\-–—]{1,40})[-–—]\s*$/.exec(text);
  if (subtitleMatch) {
    const prefix = subtitleMatch[1].trim();
    const inner = subtitleMatch[2];
    const hasVolumeMarker = /[0-9０-９〇零一二三四五六七八九十百千万億壱弐参]|第|章|話|巻|部|集|編|篇|回|弾/.test(inner);
    // 只有前缀足够长且包含日文/数字时才当作装饰副标题；
    // 避免把 "DGS -男子学園スポーツ特待生-" 这类标题的主体截成 "DGS"。
    // 日文系列名常常只有 2~3 个字（如「美尻犯 -淫肛密戯-」），同样要剥掉装饰副标题，
    // 否则首卷「美尻犯」会被当成与「美尻犯1」不同的标题，输给「美尻犯X（第 10 卷）」。
    const prefixHasJapanese = /[\u3040-\u30ff\u3400-\u9fff]/.test(prefix);
    if (!hasVolumeMarker && (prefix.length >= 4 || (prefixHasJapanese && prefix.length >= 2)) && /[\u3040-\u30ff\u3400-\u9fff0-9０-９]/.test(prefix)) text = prefix;
  }
  // 系列作品中用破折号包住的章节号（如「スペルマバイオレンス -第十章-」）是卷号，
  // 不能当作可忽略的分部标记；先保留数字再交给 stripPartMarkers。
  text = text.replace(
    /[-–—]\s*第([0-9]+|[〇零一二三四五六七八九十百千万壱弐参]+)(?:章|話|巻|部|集|編|篇|回|弾)\s*[-–—]/g,
    " $1 ",
  );
  const withoutParts = stripPartMarkers(text);
  const withNumerals = normalizeNumeralsForCompare(withoutParts);
  return hiraganaToKatakana(withNumerals.toLowerCase())
    .replace(/【[^】]*(?:off|割|限定|特典|予約|送料無料|ポイント)[^】]*】/gi, "")
    .replace(/第(\d+)(?:章|話|巻|部|集|編|篇|回|弾)/g, "$1")
    .replace(/(?<![0-9])0+([0-9])/g, "$1")
    .replace(/[\p{P}\p{S}\s]+/gu, "");
}

/**
 * 生成标题检索用的变体：去掉两端的拉丁转写/英文副标题，并尝试去掉卷号。
 * 例如 "Bijirihan 美尻犯1" → ["美尻犯", "美尻犯1", "Bijirihan 美尻犯1"]。
 */
export function titleSearchVariants(title) {
  const raw = String(title || "").normalize("NFKC").replace(/\s+/g, " ").trim();
  if (!raw) return [];
  let stripped = raw;
  for (let i = 0; i < 3; i += 1) {
    const next = stripped.replace(/^(?:\[[^\]]*\]|【[^】]*】|\([^)]*\))\s*[-–—:]*\s*/, "").trim();
    if (!next || next === stripped) break;
    stripped = next;
  }
  if (!stripped) stripped = raw;
  const variants = [];
  const push = (value) => {
    const text = String(value || "").replace(/\s+/g, " ").trim();
    if (text && text.length <= 100 && !variants.includes(text)) variants.push(text);
  };
  const hasJapanese = /[\u3040-\u30ff\u3400-\u9fff]/.test(stripped);
  if (!hasJapanese) {
    const core = stripped;
    const volume = core.split(/\s+[-–—]\s+/)[0].trim() || core;
    const spacedVolume = volume.replace(/([A-Za-z])([0-9]+)$/, "$1 $2");
    const base = volume
      .replace(/[\s._\-–—]*[0-9０-９]+$/i, "")
      .replace(/[\s._\-–—]*[IVXLC]+$/, "")
      .trim();
    push(spacedVolume);
    push(volume);
    push(base);
    push(core);
    push(raw);
    return expandTitleAliases(variants, raw);
  }
  let core = stripped
    // 去掉开头的拉丁词（如 Bijirihan / Secret File 075）。
    .replace(/^[A-Za-z][A-Za-z0-9\s'&+._–—:!,\-]*?\s*(?=[\u3040-\u30ff\u3400-\u9fff])/, "")
    .trim();
  // 去掉结尾的拉丁副标题，但保留罗马数字卷号。
  const trailing = /(?<=[\u3040-\u30ff\u3400-\u9fff0-9０-９）)」』】])\s*[-–—:]*\s*([A-Za-z][A-Za-z\s'&+._–—:!,;?\-]*)$/.exec(core);
  if (trailing) {
    const tail = trailing[1].trim();
    if (!/^[IVXLC]+$/i.test(tail) && !/^(?:ex|another)$/i.test(tail)) {
      core = core.slice(0, trailing.index).trim();
    }
  }
  if (!core) core = stripped;
  const spacedCore = core.replace(
    new RegExp(`([\\u3040-\\u30ff\\u3400-\\u9fff])((?:(?:ex|EX)?[0-9０-９]+)|(?:[IVXLC]+)|(?:[${KANJI_NUMERAL_CHARS}]+))$`),
    "$1 $2",
  );
  const base = core
    .replace(/[\s._\-–—]*(?:ex|EX)?\s*[0-9０-９]+$/i, "")
    .replace(new RegExp(`[\\s._\\-–—]*[${KANJI_NUMERAL_CHARS}]+$`), "")
    .replace(/[\s._\-–—]*[IVXLC]+$/, "")
    .replace(/[\s._\-–—]*(?:another|アナザー)$/i, "")
    .trim();
  const numeralVariants = [];
  const normalizedCore = normalizeNumeralsForCompare(core).replace(/\s+/g, " ").trim();
  const volumeMatch = /^(.+?)(\d+)$/.exec(normalizedCore);
  if (volumeMatch) {
    const prefix = volumeMatch[1].trim();
    const number = Number(volumeMatch[2]);
    if (/[\u3040-\u30ff\u3400-\u9fff]$/.test(prefix) && Number.isInteger(number) && number > 0 && number <= 3999) {
      // 站点标题可能使用罗马数字或汉字数字（例如 KO TUBE 的「美尻犯III」）。
      numeralVariants.push(`${prefix}${toRomanNumeral(number)}`, `${prefix}${toKanjiNumeral(number)}`);
    }
  }
  for (const value of [spacedCore, core, ...numeralVariants, base, stripped, raw]) push(value);
  return expandTitleAliases(variants, raw);
}

function titleAliasVariants(value) {
  const out = [];
  for (const [latin, japanese] of TITLE_ALIAS_PAIRS) {
    const latinRe = new RegExp(latin, "gi");
    if (latinRe.test(value)) out.push(value.replace(latinRe, japanese));
    if (value.includes(japanese)) out.push(value.split(japanese).join(latin));
  }
  return out;
}

function expandTitleAliases(variants, fallback) {
  const output = [];
  for (const variant of variants) {
    if (!output.includes(variant)) output.push(variant);
    for (const alias of titleAliasVariants(variant)) {
      if (alias && alias !== variant && !output.includes(alias)) output.push(alias);
    }
  }
  return output.length ? output : [fallback];
}

/** 判断标题是否带卷号（如 美尻犯1 / 美尻犯XII / 生撮り11 / Obscene Camera 001）。 */
export function hasSeriesVolume(title) {
  const variants = titleSearchVariants(title);
  if (variants.length < 2) return false;
  const compact = (value) => String(value || "").replace(/\s+/g, "");
  const volume = compact(variants[0]);
  if (!volume) return false;
  return variants.slice(1).some((variant) => {
    const compactVariant = compact(variant);
    return compactVariant.length > 0 && compactVariant.length < volume.length && volume.startsWith(compactVariant);
  });
}

/**
 * 从作品标题推断系列名（用于同系列归档）。
 * 例：「【Secret Film】 美尻犯IX -淫肛密戯-」→「美尻犯」。
 */
export function inferSeriesName(title) {
  let text = String(title || "").normalize("NFKC").trim();
  if (!text) return "";
  let evidence = false;
  for (let i = 0; i < 3; i += 1) {
    const next = text.replace(/^\s*(?:【[^】]*】|\[[^\]]*\]|\([^)]*\))\s*/, "");
    if (!next || next === text) break;
    text = next;
  }
  // 去掉不包含卷号/数字信息的破折号副标题，例如「-淫肛密戯-」。
  text = text.replace(/\s*[-–—]([^\-–—]{1,40})[-–—]\s*/g, (whole, inner) => {
    const hasVolumeMarker = /[0-9０-９〇零一二三四五六七八九十百千万億壱弐参]|第|章|話|巻|部|集|編|篇|回|弾/.test(inner);
    if (!hasVolumeMarker) evidence = true;
    return hasVolumeMarker ? whole : " ";
  });
  for (let i = 0; i < 3; i += 1) {
    const next = text.replace(/^(?:ANOTHER|Secret\s*File\s*\d+|The)\s+/i, "").trim();
    if (!next || next === text) break;
    text = next;
    evidence = true;
  }
  // 有「第N章」等章节标记时，取章节号之前的系列名。
  {
    const next = text.replace(/\s*第[0-9０-９〇零一二三四五六七八九十百千万億壱弐参]+(?:章|話|巻|部|集|編|篇|回|弾).*$/u, "").trim();
    if (next && next !== text) {
      text = next;
      evidence = true;
    }
  }
  // 「美尻犯EX V」「美尻犯EX9」等 EX 卷从 EX 开始截断。
  {
    const next = text.replace(
      /(?<=[\u3040-\u30ff\u3400-\u9fff])\s*EX\s*(?=[0-9０-９IVXLC一二三四五六七八九十])[\s\S]*$/i,
      "",
    ).trim();
    if (next && next !== text) {
      text = next;
      evidence = true;
    }
  }
  // 去掉末尾卷号（阿拉伯数字 / 罗马数字 / 汉字数字）。
  {
    const next = text.replace(
      /\s*(?:第\s*)?(?:[0-9０-９]+|[IVXLC]+|[〇零一二三四五六七八九十百千万億壱弐参]+)\s*$/u,
      "",
    ).trim();
    if (next && next !== text) {
      text = next;
      evidence = true;
    }
  }
  text = text.replace(/\s*(?:another|アナザー)$/i, "").trim();
  text = text.replace(/^[\s._\-–—:：]+|[\s._\-–—:：]+$/g, "").replace(/\s+/g, " ").trim();
  // 没有任何卷号/章节/副标题证据时不做推断，避免把整条标题当系列名；
  // 纯拉丁字母的结果更像番号前缀（KUR、KPAN），同样不当作系列名。
  if (!evidence || /^[A-Za-z]+$/.test(text)) return "";
  return [...text].length >= 2 ? text : "";
}

function compactForSeries(value) {
  return String(value ?? "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/\s+/g, "");
}

function trimSeriesDecoration(value) {
  return String(value ?? "")
    .replace(/[\s\u3000]+$/g, "")
    .replace(/[〜～~・…\-–—:：]+$/g, "")
    .trim();
}

/**
 * 标题里「系列名」之后紧跟的卷号（阿拉伯数字 / 罗马数字 / 汉字数字）。
 * 只在系列名完整出现在标题开头、且卷号是一个独立记号时返回数字，否则返回 0。
 */
function volumeAfterSeries(title, series) {
  let text = String(title ?? "").normalize("NFKC").trim();
  for (let i = 0; i < 3; i += 1) {
    const next = text.replace(/^\s*(?:【[^】]*】|\[[^\]]*\]|\([^)]*\))\s*/, "");
    if (!next || next === text) break;
    text = next;
  }
  const seriesKey = compactForSeries(series);
  if (!seriesKey) return 0;
  let acc = 0;
  let index = 0;
  while (index < text.length && acc < seriesKey.length) {
    acc += compactForSeries(text[index]).length;
    index += 1;
  }
  if (acc !== seriesKey.length) return 0;
  const head = text.slice(0, index);
  if (compactForSeries(head) !== seriesKey) return 0;
  const restRaw = text.slice(index);
  const rest = restRaw.replace(/^[\s\-_:：]+/, "");
  if (!rest) return 0;
  // 系列名以拉丁字母结尾时，若后面直接接拉丁字母/数字（如 MAX 被拆成 MA + X），不当作卷号。
  const lastSeriesChar = [...head.trim()].pop() || "";
  const firstRestChar = restRaw[0] || "";
  if (/[A-Za-z]/.test(lastSeriesChar) && /[A-Za-z0-9]/.test(firstRestChar)) return 0;

  let match = /^(?:第\s*)?([0-9]{1,4})(?![0-9A-Za-z])/.exec(rest);
  if (match) {
    const value = Number(match[1]);
    if (value > 0) return value;
  }
  match = /^(?:第\s*)?([IVXLCDMivxlcdm]+)(?![A-Za-z])/.exec(rest);
  if (match && ROMAN_NUMERAL_RE.test(match[1].toUpperCase())) {
    const value = romanToArabic(match[1].toUpperCase());
    if (value > 0) return value;
  }
  match = /^(?:第\s*)?([〇零一二三四五六七八九十百千万億壱弐参]+)/.exec(rest);
  if (match) {
    const after = rest.slice(match[0].length);
    // 汉字数字后面必须是分隔符/章节单位/结束，避免把「玖生」这类人名首字当成第 9 卷。
    if (!after || /^[\s!-/:-@\[-`{-~、。・]|^[章話巻部集編篇回弾]/.test(after)) {
      const value = Number(kanjiNumeralToArabic(match[1]));
      if (value > 0) return value;
    }
  }
  return 0;
}

/**
 * 统一系列作品标题格式：把不同来源的写法（「美尻犯XXIII」「美尻犯 XXIV」「生撮り8」
 * 「【Secret Film】 生撮り 8 -欲情少年密撮-」「CLIMAX VIII」）统一成「系列名 卷号」（阿拉伯数字）。
 * - 有 series 字段时按它匹配；没有时用 inferSeriesName 推断，并要求 inferredCounts 里该系列
 *   至少出现两次（或标题本身带卷号）才处理，避免把整句标题误当系列名。
 * - 无法确认「系列名 + 卷号」时返回 null，保持原标题不动。
 * @param {string} rawTitle 作品原标题
 * @param {string} rawSeries 来源给的系列名（可为空/“-”）
 * @param {{inferredCounts?: Map<string, number>}} [options]
 * @returns {{series: string, volume: number, title: string, inferred: boolean}|null}
 */
export function planSeriesTitle(rawTitle, rawSeries = "", options = {}) {
  const title = String(rawTitle ?? "").trim();
  if (!title) return null;
  const declared = trimSeriesDecoration(String(rawSeries ?? "").trim().normalize("NFKC"));
  const candidates = [];
  if (declared && declared !== "-") candidates.push({ series: declared, inferred: false });
  const inferredSeries = trimSeriesDecoration(inferSeriesName(title));
  if (inferredSeries && inferredSeries !== declared) candidates.push({ series: inferredSeries, inferred: true });
  for (const candidate of candidates) {
    const series = candidate.series;
    if (!series || [...series].length < 2) continue;
    if (candidate.inferred) {
      if ([...series].length > 20) continue;
      if (/[!?！？。、，,]/.test(series)) continue;
      const volumeMarked = hasSeriesVolume(title);
      const counts = options && options.inferredCounts;
      const shared =
        counts && typeof counts.get === "function" && (Number(counts.get(normalizeTitleForCompare(series))) || 0) >= 2;
      if (!volumeMarked && !shared) continue;
    }
    const volume = volumeAfterSeries(title, series);
    if (!volume) continue;
    const nextTitle = `${series} ${volume}`;
    if (nextTitle === title) continue;
    return { series, volume, title: nextTitle, inferred: candidate.inferred };
  }
  return null;
}

export function bigrams(text) {
  const chars = [...String(text || "")];
  const result = new Map();
  if (chars.length === 0) return result;
  if (chars.length === 1) {
    result.set(chars[0], 1);
    return result;
  }
  for (let i = 0; i < chars.length - 1; i += 1) {
    const gram = chars[i] + chars[i + 1];
    result.set(gram, (result.get(gram) || 0) + 1);
  }
  return result;
}
