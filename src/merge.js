import { codeMatchKeys, workCodeKeys } from "./codes.js";

const SCALAR_FILL_FIELDS = [
  "originalTitle",
  "releaseDate",
  "runtime",
  "studio",
  "label",
  "series",
  "director",
  "rating",
  "coverUrl",
  "fanartUrl",
];

function hasValue(value) {
  if (value === null || value === undefined) return false;
  if (typeof value === "string") return value.trim().length > 0;
  if (Array.isArray(value)) return value.length > 0;
  if (typeof value === "number") return Number.isFinite(value);
  return true;
}

function actorList(actors) {
  if (!Array.isArray(actors)) return [];
  return actors
    .map((actor) => (typeof actor === "string" ? { name: actor } : actor))
    .filter((actor) => actor && String(actor.name || "").trim())
    .map((actor) => ({ ...actor, name: String(actor.name).trim() }));
}

function tagList(tags) {
  return [...new Set((Array.isArray(tags) ? tags : []).map(String).map((x) => x.trim()).filter(Boolean))];
}

function imageList(images) {
  return [...new Set((Array.isArray(images) ? images : []).map(String).filter(Boolean))];
}

/**
 * 两条候选是否指向同一作品。只看编号键（含补零/已验证别名/raw.codes），
 * 绝不凭标题相似就合并，避免把同名不同作品拼在一起。
 */
export function isSameWork(left, right) {
  if (!left || !right) return false;
  if (left.source && right.source && left.source === right.source && left.externalId === right.externalId) return true;
  const leftKeys = new Set([...workCodeKeys(left).keys, ...codeMatchKeys(left.code || "")]);
  if (!leftKeys.size) return false;
  const rightKeys = workCodeKeys(right).keys;
  for (const key of rightKeys) if (leftKeys.has(key)) return true;
  return false;
}

/**
 * 用同作品的其他来源候选补齐主候选缺失字段（不覆盖主候选已有值）。
 * - 官方候选为 primary 时保留官方标题/番号/发行日/封面；只补它没有的演员、剧情等。
 * - 演员/样例图在 primary 为空时选最完整的一份，不把多语言艺名重复拼成超长列表。
 * - 标签在 primary 为空时做去重并集。
 */
export function enrichCandidate(primary, peers = []) {
  if (!primary) return primary;
  const candidates = (Array.isArray(peers) ? peers : []).filter((peer) => peer && peer !== primary && peer !== undefined);
  const matched = candidates.filter((peer) => isSameWork(primary, peer));
  if (!matched.length) return primary;

  const result = { ...primary };
  const filledFields = [];
  const usedPeers = new Set();
  const mark = (field, peer) => {
    filledFields.push(field);
    if (peer) usedPeers.add(peer.sourceName || peer.source || "unknown");
  };

  for (const field of SCALAR_FILL_FIELDS) {
    if (hasValue(result[field])) continue;
    const peer = matched.find((item) => hasValue(item[field]));
    if (!peer) continue;
    result[field] = peer[field];
    mark(field, peer);
  }

  if (!hasValue(result.plot)) {
    const peer = matched
      .filter((item) => hasValue(item.plot))
      .sort((a, b) => String(b.plot).length - String(a.plot).length)[0];
    if (peer) {
      result.plot = peer.plot;
      mark("plot", peer);
    }
  }

  if (!actorList(result.actors).length) {
    const peer = matched
      .map((item) => ({ item, actors: actorList(item.actors) }))
      .filter((entry) => entry.actors.length > 0)
      .sort((a, b) => b.actors.length - a.actors.length)[0];
    if (peer) {
      result.actors = peer.actors;
      mark("actors", peer.item);
    }
  } else {
    result.actors = actorList(result.actors);
  }

  if (!hasValue(result.tags)) {
    const tags = [];
    for (const peer of matched) {
      for (const tag of tagList(peer.tags)) if (!tags.includes(tag)) tags.push(tag);
    }
    if (tags.length) {
      result.tags = tags.slice(0, 24);
      for (const peer of matched) if (tagList(peer.tags).length) usedPeers.add(peer.sourceName || peer.source || "unknown");
      filledFields.push("tags");
    }
  } else {
    result.tags = tagList(result.tags);
  }

  if (!imageList(result.sampleImages).length) {
    const peer = matched
      .map((item) => ({ item, images: imageList(item.sampleImages) }))
      .filter((entry) => entry.images.length > 0)
      .sort((a, b) => b.images.length - a.images.length)[0];
    if (peer) {
      result.sampleImages = peer.images;
      mark("sampleImages", peer.item);
    }
  } else {
    result.sampleImages = imageList(result.sampleImages);
  }

  if (!filledFields.length) return primary;

  const raw = { ...(primary.raw && typeof primary.raw === "object" ? primary.raw : {}) };
  const codes = [];
  const addCode = (value) => {
    const code = String(value || "").trim();
    if (code && code !== "-" && !codes.includes(code)) codes.push(code);
  };
  if (Array.isArray(raw.codes)) raw.codes.forEach(addCode);
  addCode(primary.code);
  for (const peer of matched) {
    if (Array.isArray(peer.raw?.codes)) peer.raw.codes.forEach(addCode);
    addCode(peer.code);
  }
  if (codes.length > 1) raw.codes = codes;
  raw.enrichment = {
    fields: [...new Set(filledFields)],
    sources: [...usedPeers],
  };
  result.raw = raw;
  return result;
}
