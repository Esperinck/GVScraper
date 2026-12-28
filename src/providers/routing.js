import { cleanCode, codeParts, codePrefixVariants, isCodeLike } from "../codes.js";

// KO VIDEO 现行子厂牌前缀（实测 ko-video.com 各 label 页）+ 已知旧番号前缀。
const KO_PREFIXES = [
  "KG", "KGS", "KRA", "KBEA", "KERO", "KBUM", "KKUR", "KSUI", "KSF", "KPAN",
  "KLIN", "KJO", "KDPN", "KXB", "KDE", "KDG", "KIND", "KSST", "KGD", "KMD",
  "KXXX", "KZER", "KKE", "KEA",
  // 旧番号 / 可归一前缀
  "PDR", "BEA", "ERO", "BUM", "SF", "KUR", "SUI", "LIN", "JOK", "DPN", "XB",
  "DE", "DG", "IND", "SST", "GD", "MD", "XXX", "ZER", "KE", "EA",
  "KOC",
];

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
 * - 有番号：按前缀路由到对应官网 + 通用来源（gvwiki/gvdb）；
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
  const candidatePrefixes = new Set(codeSource ? codePrefixVariants(codeSource) : []);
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
