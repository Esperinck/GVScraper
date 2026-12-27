import { TAG_GLOSSARY } from "./tag-glossary.js";

function normalizeText(value) {
  return String(value ?? "").normalize("NFKC").trim();
}

function compactKey(value) {
  // 忽略空格与常见分隔符，让「スリム・細め」「スリム 細め」等写法命中同一词条。
  return normalizeText(value).toLowerCase().replace(/[\s・/／,、，×|&＆]+/g, "");
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const EXACT = new Map();
const PHRASES = [];
for (const [source, target] of Object.entries(TAG_GLOSSARY)) {
  EXACT.set(compactKey(source), target);
  const normalized = normalizeText(source);
  const hasJapanese = /[\u3040-\u30ff\u3400-\u9fff]/.test(source);
  if (hasJapanese && [...normalized].length >= 2) PHRASES.push([normalized, target]);
}
PHRASES.sort((a, b) => b[0].length - a[0].length);

const SUFFIX_RULES = [
  [/^(.+?)フェチ$/, (prefix) => `${prefix}恋物癖`],
  [/^(.+?)マニア$/, (prefix) => `${prefix}控`],
  [/^(.+?)好き$/, (prefix) => `喜欢${prefix}`],
  [/^(.+?)(?:プレイ|プレー)$/, (prefix) => `${prefix}玩法`],
  [/^(.+?)責め$/, (prefix) => `${prefix}刺激`],
  [/^(.+?)系$/, (prefix) => `${prefix}系`],
];

function normalizeOutput(value) {
  return String(value)
    .replace(/\s*[・/／]\s*/g, "、")
    .replace(/、+/g, "、")
    .replace(/\s+/g, " ")
    .trim();
}

function exactLookup(value) {
  return EXACT.get(compactKey(value));
}

function translateSegment(text, depth = 0) {
  const exact = exactLookup(text);
  if (exact) return exact;
  if (depth < 2) {
    for (const [pattern, build] of SUFFIX_RULES) {
      const match = pattern.exec(text);
      if (!match) continue;
      const prefix = translateSegment(match[1], depth + 1);
      if (prefix && prefix !== match[1]) return build(prefix);
    }
  }
  let output = text;
  for (const [source, target] of PHRASES) {
    if (!output.includes(source)) continue;
    output = output.replace(new RegExp(escapeRegExp(source), "g"), target);
  }
  return output;
}

/** 把一个来源标签转换为简体中文；未知/纯英文品牌标签保持原文。 */
export function localizeTag(tag) {
  const text = normalizeText(tag);
  if (!text) return "";
  const exact = exactLookup(text);
  if (exact) return exact;
  if (!/[\u3040-\u30ff\u3400-\u9fff]/.test(text)) return text;
  const translated = translateSegment(text);
  return translated === text ? text : normalizeOutput(translated);
}

/** 批量汉化标签并去重，保持原始顺序。 */
export function localizeTags(tags) {
  const result = [];
  for (const tag of Array.isArray(tags) ? tags : []) {
    const translated = localizeTag(tag);
    if (translated && !result.includes(translated)) result.push(translated);
  }
  return result;
}

export function localizeWorkTags(work) {
  if (!work) return work;
  const tags = localizeTags(work.tags);
  if (Array.isArray(work.tags) && tags.length === work.tags.length && tags.every((tag, index) => tag === work.tags[index])) {
    return work;
  }
  return { ...work, tags };
}

export function localizeCandidateTags(candidate) {
  if (!candidate) return candidate;
  const tags = localizeTags(candidate.tags);
  if (Array.isArray(candidate.tags) && tags.length === candidate.tags.length && tags.every((tag, index) => tag === candidate.tags[index])) {
    return candidate;
  }
  return { ...candidate, tags };
}
