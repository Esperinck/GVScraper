import { cleanCode, codeParts, codePrefixVariants, isCodeLike } from "../codes.js";
import { hasSeriesVolume } from "../parser.js";

// KO VIDEO 现行子厂牌前缀（实测 ko-video.com 各 label 页）+ 已知旧番号前缀。
export const KO_PREFIXES = [
  "KG", "KGS", "KRA", "KBEA", "KERO", "KBUM", "KKUR", "KSUI", "KSF", "KPAN",
  "KLIN", "KJO", "KDPN", "KXB", "KDE", "KDG", "KIND", "KSST", "KGD", "KMD",
  "KXXX", "KZER", "KKE", "KEA",
  // 旧番号 / 可归一前缀
  "PDR", "BEA", "ERO", "BUM", "SF", "KUR", "SUI", "LIN", "JOK", "DPN", "XB",
  "DE", "DG", "IND", "SST", "GD", "MD", "XXX", "ZER", "KE", "EA",
  "KOC",
];

// 带卷号的系列标题在没有番号时，除通用来源外再查询这些官网，补全同一系列的不同来源。
// 主要是收录 KO / Secret Film 等系列作品的站点；不广播到全部官网以免标题检索过慢。
const SERIES_TITLE_PROVIDER_IDS = new Set([
  "kocompany",
  "ko_shop",
  "kotube",
  "hunk_channel",
  "ck_download",
  "mensrush",
]);

/**
 * 按来源补充路由信息。官方 provider 的 info.codePrefixes / titleKeywords 会与这里合并；
 * universal=true 的来源在按番号搜索时总会参与，用于补全/交叉验证。
 */
export const ROUTING_OVERRIDES = {
  gvwiki: { universal: true },
  gvdb: { universal: true },
  inmu_wiki: { universal: true },
  kocompany: { prefixes: KO_PREFIXES },
  ko_shop: { prefixes: KO_PREFIXES },
};

function normalizePrefixes(values) {
  // 路由前缀按紧凑大写比较：GV-AI / GV_AI / GVAI 都归一为 GVAI。
  return [...new Set((values || []).map((value) => cleanCode(value).replace(/[^A-Z0-9]/g, "")).filter(Boolean))];
}

export function routeMeta(providerInfo) {
  const override = ROUTING_OVERRIDES[providerInfo.id] || {};
  const prefixes = normalizePrefixes([...(providerInfo.codePrefixes || []), ...(override.prefixes || [])]);
  const titleKeywords = (override.titleKeywords || providerInfo.titleKeywords || []).map((x) => String(x).toLowerCase()).filter(Boolean);
  return {
    prefixes,
    titleKeywords,
    universal: Boolean(override.universal ?? providerInfo.universal),
  };
}

/**
 * 选出本次搜索应该请求的来源集合。
 * - 明确手动输入非番号关键词：查询全部已启用来源；
 * - 有番号：查询全部已启用来源（不按来源登记的前缀过滤，避免漏掉未登记的来源，
 *   例如 ACM 只登记在部分站点，但 Men's Rush 也有数据）；
 * - 只有标题：通用来源 + titleKeywords 命中的官网。
 */
export function selectRoutedProviderIds({ providers, settings, parsed = {}, explicitQuery = "" }) {
  const enabled = (providers || []).filter(
    (p) =>
      settings?.providers?.[p.id]?.enabled !== false &&
      settings?.providerGroups?.[p.group || "japan"]?.enabled !== false,
  );
  const textQuery = String(explicitQuery || "").trim();
  if (textQuery && !isCodeLike(textQuery)) return enabled.map((p) => p.id);

  const codeSource = textQuery && isCodeLike(textQuery) ? textQuery : parsed.code || "";
  // 番号检索：遍历全部已启用来源，不按登记前缀筛选。
  if (codeSource) return enabled.map((p) => p.id);

  const candidatePrefixes = new Set();
  const title = String(parsed.title || "").toLowerCase();
  const result = [];
  for (const provider of enabled) {
    const meta = routeMeta(provider);
    if (meta.universal) {
      result.push(provider.id);
      continue;
    }
    if (
      candidatePrefixes.size &&
      meta.prefixes.some(
        (prefix) => candidatePrefixes.has(prefix) || [...candidatePrefixes].some((candidate) => candidate.startsWith(prefix)),
      )
    ) {
      result.push(provider.id);
      continue;
    }
    if (title && meta.titleKeywords.some((keyword) => title.includes(keyword))) {
      result.push(provider.id);
    }
  }
  // 无番号的系列标题（带卷号）需要更完整的数据源：除通用来源外查询收录该系列的主要官网，
  // 例如 KO VIDEO / KO-SHOP / KO TUBE / HUNK / CK DOWNLOAD / Men's Rush。
  if (!candidatePrefixes.size && title && hasSeriesVolume(parsed.title)) {
    const included = new Set(result);
    for (const provider of enabled) {
      if (SERIES_TITLE_PROVIDER_IDS.has(provider.id) && !included.has(provider.id)) {
        result.push(provider.id);
        included.add(provider.id);
      }
    }
  }
  // 纯标题且没有任何来源命中（例如通用来源被关闭、标题也不含厂牌关键词）时，
  // 退回全部已启用来源，让官方站点也能参与标题检索。
  if (!result.length && !candidatePrefixes.size && title) return enabled.map((provider) => provider.id);
  return result;
}

/** 供调试/测试：返回某编号可能命中的前缀集合。 */
export function routePrefixesForCode(code) {
  return codePrefixVariants(code);
}

export function normalizedPrefix(code) {
  const cleaned = cleanCode(code);
  if (!cleaned) return "";
  const parts = codeParts(cleaned);
  return parts?.prefix || "";
}
