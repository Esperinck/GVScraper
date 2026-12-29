import { cleanCode, codeMatchKeys, isCodeLike, workCodeKeys } from "./codes.js";
import { bigrams, normalizeTitleForCompare } from "./parser.js";

export function diceCoefficient(a, b) {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const ga = bigrams(a);
  const gb = bigrams(b);
  let overlap = 0;
  let totalA = 0;
  let totalB = 0;
  for (const count of ga.values()) totalA += count;
  for (const count of gb.values()) totalB += count;
  if (!totalA || !totalB) return 0;
  for (const [gram, count] of ga) {
    const other = gb.get(gram);
    if (other) overlap += Math.min(count, other);
  }
  return (2 * overlap) / (totalA + totalB);
}

const TRAILING_VOLUME_RE = /^(.*?)(\d+)$/;
// 同系列但卷号不同时，标题相似度的上限：Dice 对「obscenecamera1」/「obscenecamera10」
// 仍有 0.96，若不显式压下去就会把别的卷自动选中。
const VOLUME_MISMATCH_CAP = 0.35;

/** 取归一化标题末尾的卷号；纯数字标题没有系列名，不当作卷号。 */
function trailingVolume(text) {
  const match = TRAILING_VOLUME_RE.exec(String(text ?? ""));
  if (!match || !match[1]) return null;
  return { base: match[1], volume: Number(match[2]) };
}

/**
 * 两个归一化标题是否属于同一系列的不同卷。
 * 只看系列名（去掉末尾卷号）是否相近，卷号本身必须不同。
 */
export function volumesConflict(a, b) {
  const left = trailingVolume(a);
  const right = trailingVolume(b);
  if (!left || !right) return false;
  if (left.volume === right.volume) return false;
  if (left.base === right.base) return true;
  const shorter = left.base.length <= right.base.length ? left.base : right.base;
  const longer = left.base.length <= right.base.length ? right.base : left.base;
  if (shorter.length >= 4 && includesTitleSegment(longer, shorter)) return true;
  return diceCoefficient(left.base, right.base) >= 0.8;
}

/**
 * 系列第一卷常常没有卷号，而文件名可能补上「1」或「一」。
 * 归一化后「美尻犯1」与「美尻犯」应视为同一标题；其他卷号仍必须一致。
 */
export function isFirstVolumeEquivalent(a, b) {
  const ma = TRAILING_VOLUME_RE.exec(String(a ?? ""));
  const mb = TRAILING_VOLUME_RE.exec(String(b ?? ""));
  if (ma && !mb) return Number(ma[2]) === 1 && ma[1] === b;
  if (mb && !ma) return Number(mb[2]) === 1 && mb[1] === a;
  return false;
}

export function titleSimilarity(a, b) {
  const na = normalizeTitleForCompare(a);
  const nb = normalizeTitleForCompare(b);
  if (!na || !nb) return 0;
  if (na === nb) return 1;
  // 首卷无编号：文件名补的「1」/「一」与作品标题省略卷号等价。
  if (isFirstVolumeEquivalent(na, nb)) return 1;
  let dice = diceCoefficient(na, nb);
  const shorter = na.length <= nb.length ? na : nb;
  const longer = na.length <= nb.length ? nb : na;
  if (shorter.length >= 4 && includesTitleSegment(longer, shorter)) {
    dice = Math.max(dice, 0.9 + 0.1 * (shorter.length / longer.length));
  }
  // 同系列不同卷是两部作品：「Obscene Camera 001」不能因为和「猥褻カメラ010」共享系列名而拿高分。
  if (volumesConflict(na, nb)) dice = Math.min(dice, VOLUME_MISMATCH_CAP);
  return Math.min(1, dice);
}

/** 子串匹配时避免把卷号 1 当成 10 的前缀；只在数字两侧不存在额外数字时视为命中。 */
function includesTitleSegment(longer, shorter) {
  let from = 0;
  for (;;) {
    const index = longer.indexOf(shorter, from);
    if (index === -1) return false;
    const before = index > 0 ? longer[index - 1] : "";
    const after = longer[index + shorter.length] || "";
    const startOk = !/^\d/.test(shorter) || !/\d$/.test(before);
    const endOk = !/\d$/.test(shorter) || !/^\d/.test(after);
    if (startOk && endOk) return true;
    from = index + 1;
  }
}

function overlaps(parsedActors, candidateActors) {
  const left = (parsedActors || []).map((a) => normalizeTitleForCompare(typeof a === "string" ? a : a?.name)).filter(Boolean);
  const right = (candidateActors || []).map((a) => normalizeTitleForCompare(typeof a === "string" ? a : a?.name)).filter(Boolean);
  let count = 0;
  for (const name of left) {
    if (right.some((other) => other === name || (name.length >= 2 && other.includes(name)) || (other.length >= 2 && name.includes(other)))) {
      count += 1;
    }
  }
  return count;
}

/**
 * 给候选打分。文件侧只依赖解析出的编号、标题、演员方括号，候选侧是 NormalizedWork。
 * @returns {{score:number,reasons:string[]}}
 */
export function scoreCandidate(parsed, candidate) {
  const reasons = [];
  let score = 0;
  const fileCodeValues = [parsed.code || "", ...(Array.isArray(parsed.codes) ? parsed.codes : [])]
    .map((value) => cleanCode(value))
    .filter(Boolean);
  const fileKeys = [...new Set(fileCodeValues.flatMap((code) => codeMatchKeys(code)))];
  const candidateCodes = workCodeKeys(candidate);
  const codeExact = fileKeys.length > 0 && fileKeys.some((key) => candidateCodes.keys.has(key));
  const compactFileCodes = new Set(fileCodeValues.map((code) => code.replace(/[^A-Z0-9]/g, "")));
  const sameCodeText = compactFileCodes.has(cleanCode(candidate.code || "").replace(/[^A-Z0-9]/g, ""));
  const normalizedFileTitle = normalizeTitleForCompare(parsed.title || "");
  const normalizedCandidateTitle = normalizeTitleForCompare(candidate.title || "");
  const titleSim = titleSimilarity(parsed.title || "", candidate.title || "");
  const volumeConflict = volumesConflict(normalizedFileTitle, normalizedCandidateTitle);
  // 首卷无编号：文件名补的「1」/「一」与作品标题省略卷号视为同卷。
  const firstVolumeMatch =
    titleSim >= 1 &&
    normalizedFileTitle !== normalizedCandidateTitle &&
    isFirstVolumeEquivalent(normalizedFileTitle, normalizedCandidateTitle);
  const actorMatches = overlaps(parsed.actors || [], candidate.actors || []);
  const normalizedFileCode = normalizeTitleForCompare(cleanCode(parsed.code || ""));
  const meaningfulTitle =
    Boolean(normalizedFileTitle) &&
    !isCodeLike(parsed.title || "") &&
    normalizedFileTitle !== normalizedFileCode &&
    normalizedFileTitle.replace(normalizedFileCode, "").length >= 2;
  const hasFileCode = fileKeys.length > 0;

  if (codeExact) {
    // 有标题时标题是主信号（0.80），番号只作为次要确认（0.15）；
    // 文件名只有番号、没有实质标题时，番号仍承担主要权重（0.90）。
    score += meaningfulTitle ? 0.15 : 0.9;
    reasons.push("编号一致");
    if (!sameCodeText) reasons.push("番号补零/别名归一");
  } else if (fileKeys.length && candidateCodes.codes.length) {
    reasons.push("编号不同");
  } else if (!fileKeys.length) {
    reasons.push("文件名未识别出编号");
  }

  // 标题优先：有实质标题时，标题权重 0.80（文件名无番号时为 0.85）；
  // 只有纯番号文件才沿用“编号 0.90 + 标题微调 0.09”的旧逻辑。
  let titleWeight;
  if (meaningfulTitle) titleWeight = hasFileCode ? 0.8 : 0.85;
  else titleWeight = codeExact ? 0.09 : 0.74;
  const titlePart = titleSim * titleWeight;
  score += titlePart;
  if (titleSim >= 0.86) reasons.push(`标题高度相似 ${Math.round(titleSim * 100)}%`);
  else if (titleSim >= 0.5) reasons.push(`标题相似 ${Math.round(titleSim * 100)}%`);
  else if (titleSim > 0 && !codeExact) reasons.push(`标题相似度较低 ${Math.round(titleSim * 100)}%`);
  if (volumeConflict) reasons.push("卷号不同：同系列的另一卷");
  if (firstVolumeMatch) reasons.push("首卷无编号：文件名补的 1 与无卷号标题视为同卷");

  if (actorMatches > 0) {
    let actorPart;
    if (meaningfulTitle) {
      const cap = hasFileCode ? 0.05 : 0.04;
      actorPart = Math.min(cap, 0.01 + 0.01 * actorMatches);
    } else {
      actorPart = codeExact ? Math.min(0.03, 0.01 + 0.01 * actorMatches) : Math.min(0.12, 0.06 + 0.06 * actorMatches);
    }
    score += actorPart;
    reasons.push(`演员线索吻合 ×${actorMatches}`);
  }

  // 番号相同但文件名中的标题明确指向另一部作品时，不能仅凭编号自动通过（例如 BRV099 与 BRV99 的补零碰撞）。
  if (codeExact && meaningfulTitle && titleSim < 0.3) {
    score = Math.min(score, 0.62);
    // 编号精确命中但标题对不上时仍然保留为候选，不能因为分数被压到过滤线以下而完全消失。
    score = Math.max(score, 0.25);
    reasons.push("番号一致但标题不一致（标题优先于番号），降低置信度");
  }

  // 极端保护：编号不同且标题完全无关的候选不应因空字段拿分。
  if (!codeExact && titleSim < 0.25) score = Math.min(score, titleSim * 0.3);
  score = Math.max(0, Math.min(1, score));
  return { score: Math.round(score * 10000) / 10000, reasons };
}

/**
 * 给 provider 搜索结果统一评分、过滤、去重、排序。
 */
export function rankCandidates(parsed, works, { minScore = 0.2 } = {}) {
  const seen = new Set();
  const ranked = [];
  for (const work of works || []) {
    if (!work || !work.source || !work.externalId || !work.title) continue;
    const key = `${work.source}\u0000${work.externalId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const { score, reasons } = scoreCandidate(parsed, work);
    if (score < minScore) continue;
    ranked.push({ ...work, score, reasons });
  }
  const sourceCount = new Map();
  ranked.sort((a, b) => b.score - a.score || String(a.title).localeCompare(String(b.title), "ja"));
  // 每个来源最多保留 10 个，避免低质量候选淹没界面。
  return ranked.filter((item) => {
    const n = (sourceCount.get(item.source) || 0) + 1;
    sourceCount.set(item.source, n);
    return n <= 10;
  });
}

export function dedupeCandidates(candidates) {
  const seen = new Map();
  for (const item of candidates || []) {
    const key = `${item.source}\u0000${item.externalId}`;
    const code = cleanCode(item.code || "");
    // 同一来源可能在多个查询/卡片里返回同一作品，但 externalId 形态不同（带/不带锚点等）；
    // 用「来源 + 番号 + 标题」作为补充去重键，避免候选列表出现重复卡片。
    const aliasKey = code && item.title ? `${item.source}\u0000${code}\u0000${normalizeTitleForCompare(item.title)}` : null;
    const existing = seen.get(key) || (aliasKey ? seen.get(aliasKey) : null);
    if (!existing || (item.score || 0) > (existing.score || 0)) {
      seen.set(key, item);
      if (aliasKey) seen.set(aliasKey, item);
    }
  }
  return [...new Set(seen.values())];
}

/**
 * 多来源候选的默认选择策略：
 * - 每个来源只取最高分候选作为该来源标题代表；
 * - 各来源标题两两相似（>= minTitleSimilarity）时，优先选择有封面的来源；
 * - 任一来源标题差异过大时，不自动选择，等待用户手动确认；
 * - 单一来源沿用原有逻辑：最高分达到 minAutoScore 才自动选择。
 */
export function chooseDefaultCandidate(candidates, { minAutoScore = 0.9, minTitleSimilarity = 0.6 } = {}) {
  const sorted = [...(Array.isArray(candidates) ? candidates : [])]
    .filter(Boolean)
    .sort(
      (a, b) =>
        Number(b.score || 0) - Number(a.score || 0) ||
        String(a.title || "").localeCompare(String(b.title || ""), "ja"),
    );
  if (!sorted.length) {
    return { candidate: null, autoSelect: false, reason: "no_candidates", titleSimilarity: null, sources: [] };
  }
  const top = sorted[0];
  const leaders = [];
  const seenSources = new Set();
  for (const item of sorted) {
    const source = String(item.source || "");
    if (seenSources.has(source)) continue;
    seenSources.add(source);
    leaders.push(item);
  }
  const sources = leaders.map((item) => ({
    source: item.source || "",
    sourceName: item.sourceName || item.source || "",
    code: item.code || "",
    score: Number(item.score || 0),
    hasCover: Boolean(item.coverUrl),
  }));
  if (leaders.length <= 1) {
    const autoSelect = Number(top.score || 0) >= minAutoScore;
    return {
      candidate: top,
      autoSelect,
      reason: autoSelect ? "single_source" : "low_score",
      titleSimilarity: null,
      sources,
    };
  }
  let titleConsensus = 1;
  let divergentPair = null;
  for (let i = 0; i < leaders.length; i += 1) {
    for (let j = i + 1; j < leaders.length; j += 1) {
      const similarity = titleSimilarity(leaders[i].title || "", leaders[j].title || "");
      if (similarity < titleConsensus) {
        titleConsensus = similarity;
        divergentPair = {
          left: leaders[i].source || "",
          right: leaders[j].source || "",
        };
      }
    }
  }
  const roundedSimilarity = Math.round(titleConsensus * 10000) / 10000;
  if (titleConsensus < minTitleSimilarity) {
    return {
      candidate: top,
      autoSelect: false,
      reason: "title_divergence",
      titleSimilarity: roundedSimilarity,
      divergentPair,
      sources,
    };
  }
  const covered = leaders.filter((item) => item.coverUrl);
  const topScore = Math.max(...leaders.map((item) => Number(item.score || 0)));
  const gvwikiLeader = leaders.find((item) => String(item.source || "") === "gvwiki") || null;
  // 置信度相差不超过 10% 时，认为彼此“相似”，可进行来源偏好选择。
  const gvwikiSimilar = Boolean(gvwikiLeader) && Number(gvwikiLeader.score || 0) >= topScore - 0.1;
  let pool = covered.length ? covered : leaders;
  let gvwikiPreferred = false;
  if (gvwikiSimilar && gvwikiLeader.coverUrl) {
    pool = [gvwikiLeader];
    gvwikiPreferred = true;
  } else if (!covered.length && gvwikiSimilar) {
    pool = [gvwikiLeader];
    gvwikiPreferred = true;
  }
  const chosen = [...pool].sort(
    (a, b) =>
      Number(b.score || 0) - Number(a.score || 0) ||
      String(a.title || "").localeCompare(String(b.title || ""), "ja"),
  )[0];
  const autoSelect = gvwikiPreferred
    ? topScore >= minAutoScore
    : Number(chosen.score || 0) >= minAutoScore;
  return {
    candidate: chosen,
    autoSelect,
    reason: autoSelect
      ? gvwikiPreferred
        ? "gvwiki_preferred"
        : covered.length
          ? "cover_preferred"
          : "similar_sources"
      : "low_score",
    titleSimilarity: roundedSimilarity,
    pair: divergentPair,
    sources,
  };
}
