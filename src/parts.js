/**
 * 多部影片（前編/後編、上巻/下巻、1of2、Part 2、Vol.3、第1話、Disc 1 等）
 * 的本地识别。结果用于：
 * - 从标题中剥离分部标记，避免影响作品匹配；
 * - 重命名/文件夹模板的 {part}/{partLabel}/{partTotal}/{partOf}/{partSuffix}；
 * - 重命名模板未包含分部变量时自动追加“第N部”，避免上下部同名覆盖。
 */

const KANJI_DIGITS = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };

function kanjiNumber(text) {
  if (/^\d+$/.test(text)) return Number(text);
  if (text === "十") return 10;
  if (text.startsWith("十")) return 10 + (KANJI_DIGITS[text.slice(1)] || 0);
  const tenIndex = text.indexOf("十");
  if (tenIndex > 0) {
    const tens = KANJI_DIGITS[text.slice(0, tenIndex)] || 1;
    const ones = KANJI_DIGITS[text.slice(tenIndex + 1)] || 0;
    return tens * 10 + ones;
  }
  return KANJI_DIGITS[text] || 0;
}

function part(index, total, label, short, kind) {
  return {
    index,
    total: total || null,
    label,
    short: short || "",
    kind,
  };
}

const UNIT_LABELS = { 部: "部", 編: "篇", 编: "篇", 章: "章", 話: "话", 话: "话", 巻: "卷", 卷: "卷" };

const RULES = [
  {
    kind: "complete",
    // 「前後編」是一个完整版本，不是单独的上/下部，不能误判为後編。
    re: /前後編|前後篇|前編\s*[+＆&・]\s*後編|前編\s*[+＆&・]\s*后编/g,
    build: () => ({ index: null, total: null, label: "", short: "", kind: "complete" }),
  },
  {
    kind: "part",
    re: /(?<![A-Za-z0-9])(?:Part|part|PART)\s*([1-9]|1[0-9])\s*(?:(?:of|OF|Of|\/|／)\s*([1-9]|1[0-9]))?(?![A-Za-z0-9])/g,
    build: (m) => part(Number(m[1]), m[2] ? Number(m[2]) : null, `第${Number(m[1])}部`, m[1], "part"),
  },
  {
    kind: "part",
    re: /(?<![A-Za-z0-9])0?([1-9])\s*(?:of|OF|Of|\/|／)\s*([1-9])(?![A-Za-z0-9])/g,
    build: (m) => part(Number(m[1]), Number(m[2]), `第${Number(m[1])}部`, m[1], "part"),
  },
  {
    kind: "part",
    re: /第([0-9]{1,2}|[一二三四五六七八九十]+)(部|編|编|章|話|话|巻|卷)/g,
    build: (m) => {
      const index = kanjiNumber(m[1]);
      return part(index, null, `第${index}${UNIT_LABELS[m[2]] || "部"}`, String(index), "part");
    },
  },
  {
    kind: "part",
    re: /其の([一二三四五六七八九十]+)/g,
    build: (m) => {
      const index = kanjiNumber(m[1]);
      return part(index, null, `第${index}部`, String(index), "part");
    },
  },
  {
    kind: "part",
    re: /前編|前篇|前编|前部/g,
    build: () => part(1, 2, "前篇", "前", "part"),
  },
  {
    kind: "part",
    re: /後編|後篇|后编|后篇|後部/g,
    build: () => part(2, 2, "后篇", "后", "part"),
  },
  {
    kind: "part",
    re: /中編|中篇|中编|中部/g,
    build: () => part(2, 3, "中篇", "中", "part"),
  },
  {
    kind: "part",
    re: /上巻|上卷|上編|上篇|上编|上部|上集/g,
    build: () => part(1, 2, "上部", "上", "part"),
  },
  {
    kind: "part",
    re: /下巻|下卷|下編|下篇|下编|下部|下集/g,
    build: () => part(2, 2, "下部", "下", "part"),
  },
  {
    kind: "part",
    re: /中巻|中卷/g,
    build: () => part(2, 3, "中部", "中", "part"),
  },
  {
    kind: "volume",
    re: /(?<![A-Za-z])(?:Vol(?:ume)?\.?|VOL(?:UME)?\.?)\s*([1-9]|1[0-9])(?![0-9])/g,
    build: (m) => part(Number(m[1]), null, `第${Number(m[1])}卷`, m[1], "volume"),
  },
  {
    kind: "disc",
    re: /(?<![A-Za-z])(?:Disc|Disk|DISC|DISK)\s*[-_.]?\s*([1-9])(?![0-9])/g,
    build: (m) => part(Number(m[1]), null, `第${Number(m[1])}碟`, m[1], "disc"),
  },
  {
    kind: "episode",
    re: /(?<![A-Za-z])(?:EP|Ep|ep|Episode|EPISODE)\s*[-_.]?\s*0?([1-9][0-9]?)(?![0-9])/g,
    build: (m) => part(Number(m[1]), null, `第${Number(m[1])}话`, String(Number(m[1])), "episode"),
  },
];

/** 解析文件名/标题中的分部信息；没有明确标记时返回 null。 */
export function parsePartInfo(text) {
  const value = String(text ?? "");
  for (const rule of RULES) {
    rule.re.lastIndex = 0;
    const match = rule.re.exec(value);
    if (!match) continue;
    const info = rule.build(match);
    return { ...info, raw: match[0].trim() };
  }
  return null;
}

/** 从标题中移除分部标记；清理空括号、首尾分隔符与重复空白。 */
export function stripPartMarkers(text) {
  let value = String(text ?? "");
  for (const rule of RULES) {
    rule.re.lastIndex = 0;
    value = value.replace(rule.re, " ");
  }
  return value
    .replace(/[\[【(]\s*[\]】)]/g, " ")
    .replace(/\s+/g, " ")
    .replace(/^[\s._\-–—:：]+|[\s._\-–—:：]+$/g, "")
    .trim();
}

/** 重命名模板使用的自动分部后缀：有分部时返回“ - 第N部”，否则空字符串。 */
export function partSuffix(partInfo) {
  return partInfo?.label ? ` - ${partInfo.label}` : "";
}
