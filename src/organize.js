import path from "node:path";
import { AppError } from "./errors.js";
import { cleanCode, codeAliasStrings, codeParts } from "./codes.js";
import { inferSeriesName, stripPromotionalTitleTags } from "./parser.js";
import { parsePartInfo, partSuffix } from "./parts.js";

export const ORGANIZE_TOKENS = [
  "code",
  "codes",
  "newcode",
  "sourcecode",
  "title",
  "originalTitle",
  "actors",
  "actor",
  "studio",
  "label",
  "series",
  "date",
  "year",
  "runtime",
  "rating",
  "part",
  "partLabel",
  "partTotal",
  "partOf",
  "partSuffix",
];

export const FOLDER_GROUP_MODES = ["none", "label", "studio", "codeSeries", "series"];
// 可选择的分类层级：用户选定哪几类、按什么顺序，就生成对应的文件夹层级。
export const FOLDER_GROUP_LEVELS = ["studio", "label", "series", "codeSeries"];

const WINDOWS_RESERVED = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/i;

// 系列名过长通常是标题被误当作系列，作为文件夹名没有意义。
const MAX_SERIES_NAME_LENGTH = 30;

function actorNames(work) {
  return (Array.isArray(work?.actors) ? work.actors : [])
    .map((actor) => (typeof actor === "string" ? actor : actor?.name))
    .map((name) => String(name || "").trim())
    .filter(Boolean);
}

function isModernCode(code) {
  const parts = codeParts(code);
  if (!parts?.prefix) return false;
  // KO 现行前缀统一以 K 开头（KPAN/KBEA/KERO/KBUM/KKUR/KSUI/KRA/...）。
  return /^K[A-Z]{1,}/.test(parts.prefix);
}

/**
 * 返回作品的首选番号（重命名/NFO 使用）。
 * 多个番号同时存在时优先 KO 现行 K 前缀新番号（如 PDR19 + KPAN019 → KPAN019，
 * ERS139 + KERO140 → KERO140）；其余情况保持主候选来源番号。
 */
export function choosePreferredCode(work) {
  if (!work) return "";
  const codes = [];
  const add = (value) => {
    const code = String(value || "").trim();
    if (code && code !== "-" && !codes.includes(code)) codes.push(code);
  };
  add(work.code);
  if (Array.isArray(work.codes)) work.codes.forEach(add);
  if (Array.isArray(work.raw?.codes)) work.raw.codes.forEach(add);
  if (!codes.length) return "";
  const primary = String(work.code || "").trim();
  if (primary && isModernCode(primary)) return primary;
  const modern = codes.find((code) => isModernCode(code));
  if (modern) return modern;
  const modernAlias = codes.flatMap((code) => codeAliasStrings(code)).find((code) => isModernCode(code));
  return modernAlias || primary || codes[0];
}

/**
 * 重命名/文件夹命名统一展示的全部同系列番号。
 * 主番号优先，其余 raw.codes 原样保留；已知别名前缀缺失时补齐。
 * 例：KPP-1006 + CAPY-1005、KPAN019 + PDR19。
 */
export function displayCodeAliases(work) {
  if (!work) return [];
  const preferred = choosePreferredCode(work);
  const rawCodes = [];
  const collect = (value) => {
    const code = cleanCode(value);
    if (code && code !== "-" && !rawCodes.includes(code)) rawCodes.push(code);
  };
  collect(work.code);
  if (Array.isArray(work.codes)) work.codes.forEach(collect);
  if (Array.isArray(work.raw?.codes)) work.raw.codes.forEach(collect);
  const out = [];
  const seen = new Set();
  const add = (value) => {
    const code = cleanCode(value);
    if (!code || code === "-") return;
    const parts = codeParts(code);
    const key = parts && parts.number !== null ? `${parts.prefix}#${parts.number}#${parts.suffix}` : code;
    if (seen.has(key)) return;
    seen.add(key);
    out.push(code);
  };
  add(preferred);
  for (const code of rawCodes) add(code);
  for (const code of rawCodes) for (const alias of codeAliasStrings(code)) add(alias);
  for (const alias of codeAliasStrings(preferred)) add(alias);
  return out;
}

export function buildTokenContext(work, partInfo = null, options = {}) {
  const preferred = choosePreferredCode(work);
  const displayCodes = displayCodeAliases(work);
  const codeText = displayCodes.join(" + ");
  const actors = actorNames(work);
  const date = String(work.releaseDate || "");
  const rawTitle = String(work.title || "");
  const title = options.stripTitlePromotions === false ? rawTitle : stripPromotionalTitleTags(rawTitle);
  return {
    code: codeText,
    codes: codeText,
    newcode: preferred,
    sourcecode: String(work.code || ""),
    title,
    originalTitle: String(work.originalTitle || rawTitle),
    actors: actors.join("、"),
    actor: actors[0] || "",
    studio: String(work.studio || ""),
    label: String(work.label || ""),
    series: String(work.series || ""),
    date,
    year: /^\d{4}/.test(date) ? date.slice(0, 4) : "",
    runtime: work.runtime !== null && work.runtime !== undefined ? String(work.runtime) : "",
    rating: work.rating !== null && work.rating !== undefined ? String(work.rating) : "",
    part: partInfo?.short || "",
    partLabel: partInfo?.label || "",
    partTotal: partInfo?.total ? String(partInfo.total) : "",
    partOf: partInfo?.label ? (partInfo.index && partInfo.total ? `${partInfo.index}/${partInfo.total}` : partInfo.label) : "",
    partSuffix: partSuffix(partInfo),
  };
}

/** 替换 {token} 变量；未知 {xxx} 与其他自定义字符原样保留。 */
export function renderNameTemplate(template, work, partInfo = null, options = {}) {
  const context = buildTokenContext(work, partInfo, options);
  return String(template ?? "").replace(/\{([A-Za-z][A-Za-z0-9_]*)\}/g, (whole, key) =>
    Object.prototype.hasOwnProperty.call(context, key) ? context[key] : whole,
  );
}

/** 清理 Windows/媒体库不安全的路径片段，同时保留中文、日文、括号、连字符等自定义字符。 */
export function sanitizePathComponent(input, { maxLength = 120, maxBytes = 240, fallback = "未命名" } = {}) {
  let text = String(input ?? "").normalize("NFC");
  text = text.replace(/[\u0000-\u001F\u007F<>:"/\\|?*]/g, " ");
  text = text.replace(/\s+/g, " ").trim();
  // Windows 不允许文件名以点或空格结尾。
  text = text.replace(/[. ]+$/g, "").trim();
  if (!text) text = fallback;
  if (WINDOWS_RESERVED.test(text)) text = `_${text}`;
  let chars = [...text];
  if (chars.length > maxLength) text = chars.slice(0, maxLength).join("").replace(/[. ]+$/g, "").trim();
  if (maxBytes > 0) {
    chars = [...text];
    let bytes = 0;
    let end = chars.length;
    for (let index = 0; index < chars.length; index += 1) {
      const size = Buffer.byteLength(chars[index], "utf8");
      if (bytes + size > maxBytes) {
        end = index;
        break;
      }
      bytes += size;
    }
    if (end < chars.length) text = chars.slice(0, end).join("").replace(/[. ]+$/g, "").trim();
  }
  if (!text) text = fallback;
  return text;
}

function usableGroupValue(value) {
  const text = String(value || "").trim();
  return text && text !== "-" ? text : "";
}

const FOLDER_GROUP_ALIASES = [
  {
    display: "Capybara カピバラワークス",
    keys: [
      "Capy カピバラワークス",
      "Capybara カピバラワークス",
      "カピバラワークス",
      "Capybara Works",
      "Capy Works",
      "Capybara",
      "Capy",
      "カピバラ",
    ],
  },
  {
    display: "KO VIDEO",
    keys: [
      "KO",
      "KO-VIDEO",
      "KO VIDEO",
      "KO COMPANY",
      "KO TUBE",
      "ケーオーカンパニー",
      "ケーオーチューブ",
      "KOカンパニー",
      "KO COMPANY VIDEO",
    ],
  },
  {
    display: "HUNK",
    keys: [
      "HUNK",
      "HUNK VIDEO",
      "HUNKオリジナル",
      "HUNK ORIGINAL",
      "MEGA HUNK",
      "MEGA HUNK Ch",
      "メガハンク",
    ],
  },
  {
    display: "Healing Boy Movie",
    keys: ["Healing Boy Movie", "HealingBoyMovie"],
  },
  {
    display: "ディグオーバー Diggover",
    keys: ["ディグオーバー Diggover", "Diggover ディグオーバー", "ディグオーバー", "Diggover", "Dig Over"],
  },
  {
    display: "TRANCE VIDEO",
    keys: ["TRANCE VIDEO", "TRANCE"],
  },
  {
    display: "BRAVO!",
    keys: ["BRAVO!", "BRAVO", "BRAVO WORKS", "BRAVO-WORKS"],
  },
  {
    display: "Men's Rush.tv",
    keys: ["Men's Rush.tv", "Men’s Rush.tv", "Men's Rush", "Men’s Rush", "メンズラッシュ", "mensrush"],
  },
  {
    display: "CLUB CK COAT",
    keys: ["CLUB CK COAT", "COAT", "COAT CORPORATION", "CLUB CK"],
  },
  {
    display: "G@MES",
    keys: ["G@MES", "G@MES VIDEO"],
  },
  {
    display: "GET-film",
    keys: ["GET-film", "GET-FILM", "ゲットフィルム"],
  },
  {
    display: "G-ONA",
    keys: ["G-ONA", "GONA"],
  },
];

function normalizeGroupText(value) {
  return String(value ?? "")
    .normalize("NFKC")
    .replace(/[\u2018\u2019\u02BC]/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function groupAliasKey(value) {
  const tokens = normalizeGroupText(value)
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
  if (!tokens.length) return "";
  // 多词名称按词排序后再比较：让「Diggover ディグオーバー」与「ディグオーバー Diggover」、
  // 「Healing Boy Movie」与「HealingBoyMovie」这类同一厂商的不同写法落到同一个键。
  return tokens.sort().join("");
}

const FOLDER_GROUP_ALIAS_LOOKUP = (() => {
  const map = new Map();
  for (const group of FOLDER_GROUP_ALIASES) {
    for (const key of group.keys) map.set(groupAliasKey(key), group.display);
  }
  return map;
})();

function canonicalGroupName(value, fallback, settings = {}) {
  const raw = normalizeGroupText(value);
  if (!raw) return fallback;
  const key = groupAliasKey(raw);
  const alias = FOLDER_GROUP_ALIAS_LOOKUP.get(key);
  if (alias) return alias;
  // 库中出现过的名称按归一化键合并：同一厂商/系列的多种写法统一用最常见的那一种。
  const known = settings.groupNames && typeof settings.groupNames === "object" ? settings.groupNames[key] : "";
  // 采用库中最常见的写法，但仍按未登记名称的统一大写规范输出，避免整体改目录名。
  if (known) return String(known).toUpperCase();
  // 未登记名称统一拉丁字母大写，至少消除大小写差异；日文与自定义符号保留。
  return raw.toUpperCase();
}

const ACCEED_GROUP_PREFIXES = new Set(["ACSM", "ACST", "ACD", "OCON"]);

/**
 * 厂商/厂牌名称去重归一：同一家公司的多种写法（KO-VIDEO / KO / KO COMPANY / KOカンパニー…）
 * 统一成同一个显示名，供 NFO 的 <studio> / <label> 使用。
 */
export function canonicalGroupLabel(value, settings = {}) {
  const raw = normalizeGroupText(value);
  if (!raw) return "";
  return canonicalGroupName(raw, "", settings);
}

// 系列名末尾常见的装饰符号（「スペルマバイオレンス 〜」这类抓取残留）不作为系列名的一部分。
function trimSeriesDecoration(value) {
  return String(value ?? "")
    .replace(/[\s\u3000]+$/g, "")
    .replace(/[〜～~・…\-–—:：;；、,，。.]+$/g, "")
    .trim();
}

function inferredFolderGroup(work) {
  if (work?.source === "acceed_official") return "ACCEED";
  const preferred = choosePreferredCode(work);
  const prefix = codeParts(preferred)?.prefix || "";
  return ACCEED_GROUP_PREFIXES.has(prefix) ? "ACCEED" : "";
}

/**
 * 独立作品文件夹的上一级分组名：
 * - label：厂牌优先，缺失回退制作商；
 * - studio：制作商；
 * - codeSeries：优先使用新番号的字母前缀（KPAN019 → KPAN、BR-099 → BR）。
 */
export function resolveFolderGroupName(work, groupBy, settings = {}) {
  const mode = FOLDER_GROUP_MODES.includes(String(groupBy || "")) ? String(groupBy) : "none";
  if (mode === "none") return "";
  let raw = "";
  let fallback = "未分类";
  if (mode === "label") {
    raw = usableGroupValue(work?.label) || usableGroupValue(work?.studio) || inferredFolderGroup(work);
    fallback = "未分类厂牌";
  } else if (mode === "studio") {
    raw = usableGroupValue(work?.studio) || inferredFolderGroup(work);
    fallback = "未分类制作商";
  } else if (mode === "codeSeries") {
    const preferred = choosePreferredCode(work);
    raw = codeParts(preferred)?.prefix || String(preferred || "").replace(/[-_].*$/, "");
    fallback = "未分类系列";
  } else if (mode === "series") {
    const title = work?.title || work?.originalTitle || "";
    const series = usableGroupValue(work?.series);
    const seriesKey = groupAliasKey(series);
    // 某些来源把厂牌名塞进 series 字段（如 Secret Film / S. STAR / KOカンパニー），
    // 这类值与厂牌、制作商或库中已知分组同名，不能当作系列名，改为从标题推断。
    const labelLike = Boolean(seriesKey) && labelVocabularyKeys(work, settings).has(seriesKey);
    // series 字段只是把标题原样重复一遍时同样不可用。
    const titleLike = Boolean(seriesKey) && seriesKey === groupAliasKey(title);
    if (series && !labelLike && !titleLike && [...series].length <= MAX_SERIES_NAME_LENGTH) raw = series;
    else raw = inferSeriesName(title);
    raw = trimSeriesDecoration(raw);
    // 作为分组下的系列子文件夹时（seriesFallback: ""）没有依据就不建文件夹。
    fallback = settings.seriesFallback === "" ? "" : "未分类系列";
  }
  const display = mode === "codeSeries" ? raw || fallback : canonicalGroupName(raw, fallback, settings);
  if (!display) return "";
  return sanitizePathComponent(display, { maxLength: 80, fallback });
}

/**
 * 解析要生成的文件夹层级（有序）。
 * 新设置 folderGroupPath 直接给出层级列表（例如 ["studio", "series"] → 厂商\系列）；
 * 旧设置 folderGroupBy + folderSeriesSubfolder 继续兼容，等价于 [folderGroupBy, "series"]。
 */
export function resolveFolderGroupLevels(settings = {}) {
  const levels = [];
  const add = (value) => {
    const level = String(value || "");
    if (!FOLDER_GROUP_LEVELS.includes(level) || levels.includes(level)) return;
    levels.push(level);
  };
  const configured = Array.isArray(settings.folderGroupPath) ? settings.folderGroupPath : [];
  for (const level of configured) add(level);
  if (!levels.length) {
    if (FOLDER_GROUP_MODES.includes(String(settings.folderGroupBy || "")) && settings.folderGroupBy !== "none") {
      add(settings.folderGroupBy);
    }
  }
  if (settings.folderSeriesSubfolder === true && levels.length && !levels.includes("series")) add("series");
  return levels;
}

function samePath(left, right) {
  const a = path.resolve(left);
  const b = path.resolve(right);
  return process.platform === "win32" || process.platform === "darwin" ? a.toLowerCase() === b.toLowerCase() : a === b;
}

function matchesTrailingSegments(dir, segments) {
  const normalize = (value) =>
    process.platform === "win32" || process.platform === "darwin"
      ? String(value).toLowerCase()
      : String(value);
  let current = path.resolve(dir);
  for (let index = segments.length - 1; index >= 0; index -= 1) {
    if (normalize(path.basename(current)) !== normalize(segments[index])) return false;
    const parent = path.dirname(current);
    if (parent === current) return false;
    current = parent;
  }
  return true;
}

function addGroupAliasKeys(keys, value) {
  const raw = normalizeGroupText(value);
  if (!raw) return;
  const key = groupAliasKey(raw);
  if (!key) return;
  keys.add(key);
  const display = FOLDER_GROUP_ALIAS_LOOKUP.get(key);
  if (!display) return;
  for (const group of FOLDER_GROUP_ALIASES) {
    if (group.display !== display) continue;
    for (const alias of group.keys) keys.add(groupAliasKey(alias));
  }
}

/** 系列名的比较键：忽略大小写、空白与标点，便于系列→厂牌映射查找。 */
export function seriesGroupKey(value) {
  return groupAliasKey(value);
}

function labelVocabularyKeys(work, settings = {}) {
  const keys = new Set();
  addGroupAliasKeys(keys, work?.label);
  addGroupAliasKeys(keys, work?.studio);
  addGroupAliasKeys(keys, inferredFolderGroup(work));
  for (const value of Array.isArray(settings.knownGroupLabels) ? settings.knownGroupLabels : []) {
    addGroupAliasKeys(keys, value);
  }
  return keys;
}

function knownGroupDirectoryKeys(work, settings = {}) {
  const keys = new Set();
  addGroupAliasKeys(keys, work?.label);
  addGroupAliasKeys(keys, work?.studio);
  // 库中已出现过的厂牌/制作商名，用于识别旧目录与判断 series 字段是否其实是厂牌。
  for (const value of Array.isArray(settings.knownGroupLabels) ? settings.knownGroupLabels : []) {
    addGroupAliasKeys(keys, value);
  }
  for (const mode of FOLDER_GROUP_MODES) {
    if (mode === "none") continue;
    addGroupAliasKeys(keys, resolveFolderGroupName(work, mode, settings));
  }
  return keys;
}

/**
 * 计算整理目标（纯函数，不访问磁盘）。
 * - renameEnabled：按 renameTemplate 重命名影片（保留原扩展名）。
 * - moveEnabled：移动到 moveToDir；未设置目录时报配置错误。
 * - folderPerWork：在目标基准目录下按 folderTemplate 建立作品独立文件夹。
 *   未启用 moveEnabled 时，独立文件夹建在当前影片目录内；已经在同名文件夹内时保持原地。
 * - folderGroupBy：按厂牌/制作商/番号系列建立分组文件夹；不依赖 folderPerWork。
 *   开启独立作品文件夹时分组位于作品文件夹之上，否则直接把影片放入分组目录。
 */
export function buildOrganizationPlan({ row, work, settings = {} }) {
  if (!row || !work) throw new AppError(400, "ORGANIZE_INPUT", "缺少文件或作品信息，无法计算整理目标");
  const renameEnabled = settings.renameEnabled === true;
  const moveEnabled = settings.moveEnabled === true;
  const folderPerWork = settings.folderPerWork === true;
  const stripTitlePromotions = settings.stripTitlePromotions !== false;
  const folderGroupBy = FOLDER_GROUP_MODES.includes(String(settings.folderGroupBy || "")) ? String(settings.folderGroupBy) : "none";
  // 用户选定的分类层级（有序）：厂商 / 厂牌 / 作品系列 / 番号系列。
  const folderGroupLevels = resolveFolderGroupLevels(settings);
  const seriesLevelIndex = folderGroupLevels.indexOf("series");
  const currentDir = path.dirname(row.path);
  const partInfo = parsePartInfo(row.filename || row.path) || parsePartInfo(path.basename(row.path));
  const knownGroupKeys = knownGroupDirectoryKeys(work, settings);
  let baseDir = currentDir;
  if (moveEnabled) {
    const rawTarget = String(settings.moveToDir || "").trim();
    if (!rawTarget) throw new AppError(400, "ORGANIZE_CONFIG", "已启用移动文件，但未配置移动目标目录");
    baseDir = path.resolve(rawTarget);
  }

  let folderName = null;
  let seriesGroupName = seriesLevelIndex >= 0
    ? resolveFolderGroupName(work, "series", { ...settings, seriesFallback: "" })
    : "";
  // 只为多个作品共用的系列建子文件夹；单部作品独有的推断名不单独成夹，避免一层无意义目录。
  if (seriesGroupName && seriesLevelIndex > 0 && settings.seriesCounts && typeof settings.seriesCounts === "object") {
    const shared = Number(settings.seriesCounts[seriesGroupKey(seriesGroupName)] || 0);
    if (!(shared >= 2)) seriesGroupName = "";
  }
  // 同系列统一归入该系列的主厂牌目录：来源缺失厂牌、或个别作品挂在副厂牌时，
  // 仍与系列里其他作品合并到同一个厂牌\系列 目录。
  const seriesLabelMap =
    settings.seriesLabelMap && typeof settings.seriesLabelMap === "object" ? settings.seriesLabelMap : null;
  const seriesLabel =
    seriesLevelIndex > 0 && folderGroupLevels.includes("label") && seriesGroupName && seriesLabelMap
      ? String(seriesLabelMap[seriesGroupKey(seriesGroupName)] || "").trim()
      : "";
  const groupWork = seriesLabel ? { ...work, label: seriesLabel } : work;
  if (seriesLabel) addGroupAliasKeys(knownGroupKeys, seriesLabel);
  const groupSegments = [];
  const seenGroupKeys = new Set();
  for (const level of folderGroupLevels) {
    const name = level === "series" ? seriesGroupName : resolveFolderGroupName(level === "label" ? groupWork : work, level, settings);
    if (!name) continue;
    const key = groupAliasKey(name);
    // 同名层级只保留第一次出现（如标为系列但其实等于厂牌），不重复建一层同名目录。
    if (key && seenGroupKeys.has(key)) continue;
    if (key) seenGroupKeys.add(key);
    groupSegments.push(name);
  }
  const groupName = groupSegments.length ? groupSegments[groupSegments.length - 1] : null;
  let targetDir = baseDir;
  if (folderPerWork) {
    const folderTemplate = String(settings.folderTemplate || "{code} {title}").trim() || "{code} {title}";
    folderName = sanitizePathComponent(renderNameTemplate(folderTemplate, work, partInfo, { stripTitlePromotions }), {
      maxLength: 100,
      fallback: choosePreferredCode(work) || "未命名作品",
    });
    const nested = groupSegments.length
      ? path.join(baseDir, ...groupSegments, folderName)
      : path.join(baseDir, folderName);
    if (!moveEnabled && path.basename(currentDir) === folderName) {
      const parentDir = path.dirname(currentDir);
      if (!groupSegments.length) {
        targetDir = currentDir;
      } else if (matchesTrailingSegments(parentDir, groupSegments)) {
        targetDir = currentDir;
      } else {
        // 旧结构可能已经在别的分组目录下；识别已知分组名后回到共同根目录再建新分组。
        const rootDir = knownGroupKeys.has(groupAliasKey(path.basename(parentDir))) ? path.dirname(parentDir) : parentDir;
        targetDir = path.join(rootDir, ...groupSegments, folderName);
      }
    } else if (
      !moveEnabled &&
      groupSegments.length &&
      matchesTrailingSegments(currentDir, groupSegments)
    ) {
      targetDir = path.join(currentDir, folderName);
    } else if (
      !moveEnabled &&
      groupSegments.length &&
      path.basename(currentDir) === groupSegments[0]
    ) {
      targetDir = path.join(currentDir, ...groupSegments.slice(1), folderName);
    } else {
      targetDir = nested;
    }
  } else if (groupSegments.length) {
    if (moveEnabled) {
      targetDir = path.join(baseDir, ...groupSegments);
    } else {
      const parentDir = path.dirname(currentDir);
      if (matchesTrailingSegments(currentDir, groupSegments)) {
        targetDir = currentDir;
      } else if (groupSegments.length === 1) {
        const singleGroup = groupSegments[0];
        if (knownGroupKeys.has(groupAliasKey(path.basename(currentDir)))) {
          // 旧分组目录别名（如 KO-VIDEO → KO VIDEO）回到同级再建规范分组目录。
          targetDir = path.join(parentDir, singleGroup);
        } else if (knownGroupKeys.has(groupAliasKey(path.basename(parentDir)))) {
          // 关闭独立作品文件夹时，把影片从作品文件夹移到分组目录。
          targetDir = path.join(path.dirname(parentDir), singleGroup);
        } else {
          targetDir = path.join(baseDir, singleGroup);
        }
      } else if (path.basename(currentDir) === groupSegments[0]) {
        targetDir = path.join(currentDir, ...groupSegments.slice(1));
      } else {
        targetDir = path.join(baseDir, ...groupSegments);
      }
    }
  }

  let targetFilename = row.filename;
  if (renameEnabled) {
    const template = String(settings.renameTemplate || "{code} - {title}").trim() || "{code} - {title}";
    const renameMaxLengthRaw = Number(settings.renameMaxLength);
    const renameMaxLength = Number.isFinite(renameMaxLengthRaw)
      ? Math.max(20, Math.min(200, Math.round(renameMaxLengthRaw)))
      : 150;
    let renderedRaw = renderNameTemplate(template, work, partInfo, { stripTitlePromotions });
    // 模板未写分部变量且模板本身也没有硬编码分部名时，自动追加「- 第N部」，避免上下部同名冲突。
    const hasPartToken = /\{(?:part|partLabel|partTotal|partOf|partSuffix)\}/i.test(template);
    if (
      partInfo?.label &&
      !hasPartToken &&
      !renderedRaw.includes(partInfo.label) &&
      !(partInfo.raw && renderedRaw.includes(partInfo.raw))
    ) {
      renderedRaw = `${renderedRaw}${partSuffix(partInfo)}`;
    }
    let rendered = sanitizePathComponent(renderedRaw, {
      maxLength: renameMaxLength,
      fallback: choosePreferredCode(work) || "未命名影片",
    });
    if (row.ext && rendered.toLowerCase().endsWith(String(row.ext).toLowerCase())) {
      rendered = rendered.slice(0, -row.ext.length).replace(/[. ]+$/g, "").trim() || choosePreferredCode(work) || "未命名影片";
    }
    targetFilename = `${rendered}${row.ext}`;
  }

  const targetPath = path.join(targetDir, targetFilename);
  return {
    currentDir,
    baseDir,
    targetDir,
    targetFilename,
    targetPath,
    folderName,
    groupName,
    groupPath: groupSegments,
    folderGroupBy,
    folderGroupPath: folderGroupLevels,
    part: partInfo || null,
    moveRequested: moveEnabled || folderPerWork || Boolean(groupName),
    renameRequested: renameEnabled,
    videoChanged: !samePath(row.path, targetPath) || path.basename(row.path) !== targetFilename,
  };
}
