# 第二批官网适配器契约

在第一批（HUNK CHANNEL、GAMES VIDEO、ACCEED、COAT、GVDB）与原有 GVWiKi/KO 基础上，再接入 7 个厂商官网。只抓公开页面；年龄确认、旧式 frame/JS 入口、编码问题由适配器处理；不处理会员登录/CAPTCHA/付费内容；登录墙后的字段保持空并在 raw 标注，不伪造。

## 文件、ID、Scope

| 文件（只写这些） | info.id | 站点/入口 | 测试/fixture |
|---|---|---|---|
| `src/providers/japanpictures.js` | `japan_pictures` | JAPAN PICTURES，先试 `http://www.japan-pic.com/`（HTTPS 证书异常，不忽略校验错误；入口可能为小页面/框架/年龄页） | `tests/japanpictures.test.js`、`tests/fixtures/japanpictures/` |
| `src/providers/field1.js` | `field1` | FIELD EXPRESS，`https://field1.co.jp/` 或 `www.field1.co.jp` | `tests/field1.test.js`、`tests/fixtures/field1/` |
| `src/providers/bravo.js` | `bravo_works` | BRAVO WORKS（BRAVO!/ooooPS!/AJITO/Lucifer 等），`https://www.bravo-japan.com/` | `tests/bravo.test.js`、`tests/fixtures/bravo/` |
| `src/providers/exfeed.js` | `exfeed` | EXFEED，`https://exfeed.jp/`（入口为年龄确认页，需找公开作品页） | `tests/exfeed.test.js`、`tests/fixtures/exfeed/` |
| `src/providers/nsch.js` | `ns_ch` | NS-CH，`https://ns-ch.com/` | `tests/nsch.test.js`、`tests/fixtures/nsch/` |
| `src/providers/justice.js` | `justice` | JUSTICE，`https://www.justice01.com/`（可能旧式页/框架） | `tests/justice.test.js`、`tests/fixtures/justice/` |
| `src/providers/kaimeikan.js` | `kaimeikan` | 海鳴館，`https://www.kaimeikan.co.jp/`（入口小/年龄页，需找公开作品页） | `tests/kaimeikan.test.js`、`tests/fixtures/kaimeikan/` |

Lead 负责：`src/providers/index.js`、`src/providers/routing.js`、`src/config.js`、UI/README 等集成文件；**不要修改这些以及 scope 外文件**。不新增 npm 依赖，不 git commit。

## 统一接口

```js
export const info = {
  id: "field1",
  name: "FIELD EXPRESS",
  homepage: "https://field1.co.jp/",
  description: "中文说明",
  mode: "按需查询",
  kind: "official",
  hosts: ["field1.co.jp", "www.field1.co.jp"],
  codePrefixes: ["..."],   // 实测/公开页确认的番号前缀，大写（路由用，可留 [] 但尽量给出）
  titleKeywords: [],       // 可选：文件名中可识别该厂牌的线索
};

export function createProvider(options = {}) {
  // options: { baseUrl?, delayMs?=900, timeoutMs?, fetchImpl?, userAgent?, cache? }
  return {
    info,
    supportsUrl(url),                    // boolean；http/https，对应域名
    async search(query, { limit = 8 } = {}),  // -> NormalizedWork[]
    async fetchDetail(ref),              // 详情 URL 或 externalId -> NormalizedWork
  };
}
```

NormalizedWork 字段沿用 `docs/CONTRACT.md`：
`source, externalId, sourceUrl, code, title, originalTitle, plot, releaseDate, runtime, studio, label, series, director, rating, coverUrl, fanartUrl, sampleImages[], actors[{name}], tags[], raw{}`。

约定：

- 默认限速约 900ms，同一实例串行；缓存实例内有效，返回副本互不污染。
- `search` 支持番号（含带连字符/不带连字符、销售后缀）及标题/演员关键词；解析失败或无结果返回 `[]`，不编造。
- `fetchDetail` 接受详情页绝对 URL、站内路径、externalId；不存在的编号抛清晰中文错误。
- 所有相对图片转绝对 URL；HTML 实体解码；按响应/页面 charset 解码（Shift_JIS/CP932/EUC-JP/UTF-8）。
- 找到真实搜索/列表/详情路由优先；若本站为登录墙/仅公告，则像第一批 COAT 一样明确降级并报告，不要伪造缺失字段。
- `raw` 可放 `{productCode, detailRestricted, fallback, ...}` 等排查信息。

## 测试与真实冒烟

- 每个适配器至少 8 项离线测试：info/supportsUrl、搜索解析（番号+关键词）、详情字段、相对 URL/实体/编码、无结果/错误、非法 ref、限速/缓存、参数校验。
- fixture 使用真实公开 HTML（可裁剪脚本/广告，结构真实）；测试不访问外网。
- 运行：`node --test --test-isolation=none tests/<name>.test.js`（在 gvscraper 目录）。
- 真实冒烟：用 `getUniversalFetch`（来自 `src/bridge.js`，本机 Python 桥）做少量查询；确认至少 1 个真实番号/作品能解析。若站点被登录/验证码彻底挡住，说明实际可达范围与降级行为。
- 完成后 `team_task_update complete`，回报：实际 URL 路由、fixture 列表、测试数量/结果、真实冒烟样例、字段缺失、建议 `codePrefixes/titleKeywords`。
