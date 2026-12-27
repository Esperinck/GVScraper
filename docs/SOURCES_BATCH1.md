# 第一批新增来源适配器契约

在原有 `gvwiki`、`kocompany` 基础上新增 5 个 Provider。每个适配器必须真实可用、只抓公开页面，不处理登录/CAPTCHA/付费内容；默认礼貌限速（官网约 800–1000ms），支持注入 `fetchImpl` 与 `delayMs` 做离线测试。

## Provider 文件与 ID

| 文件（scope） | info.id | 站点 | 备注 |
|---|---|---|---|
| `src/providers/hunk.js` | `hunk_channel` | HUNK CHANNEL / G@MES 官方配信 `https://www.hunk-ch.com/` | 入口 `index2.php`；需找站内搜索与作品详情真实路由 |
| `src/providers/acceed.js` | `acceed_official` | ACCEED 官网 `https://acceed.jp/` | 入口 `top_index.php`；年龄确认后为公开作品页 |
| `src/providers/gamesvideo.js` | `games_video` | GAMES VIDEO / G@MES 官方通贩 `https://www.games-video.co.jp/` | 入口 `dvd_index.php`；旧式静态 HTML，注意 Shift_JIS/UTF-8 编码 |
| `src/providers/coat.js` | `coat_official` | COAT 官网 `http://www.coat.co.jp/` | HTTPS 证书异常，用 HTTP 入口验证；不要把证书错误静默忽略 |
| `src/providers/gvdb.js` | `gvdb` | GVDB `https://md.gvdb.org/` | 公共演员/作品资料库；站内搜索 `?s=<关键词>` 返回演员卡与出演作品，可按番号聚合作品候选 |

测试与 fixture 写入边界：

- `hunk-dev`：`src/providers/hunk.js`、`tests/hunk.test.js`、`tests/fixtures/hunk/`
- `acceed-dev`：`src/providers/acceed.js`、`tests/acceed.test.js`、`tests/fixtures/acceed/`
- `games-dev`：`src/providers/gamesvideo.js`、`tests/gamesvideo.test.js`、`tests/fixtures/gamesvideo/`
- `coat-dev`：`src/providers/coat.js`、`tests/coat.test.js`、`tests/fixtures/coat/`
- `gvdb-dev`：`src/providers/gvdb.js`、`tests/gvdb.test.js`、`tests/fixtures/gvdb/`
- Lead：`src/providers/index.js`、`src/config.js`、`src/service.js`、UI/README 等集成文件

## 统一接口（与原契约一致）

```js
export const info = {
  id: "hunk_channel",
  name: "HUNK CHANNEL",
  homepage: "https://www.hunk-ch.com/",
  description: "中文说明",
  mode: "按需查询",
  kind: "official",           // official | database
  hosts: ["www.hunk-ch.com", "hunk-ch.com"],
  codePrefixes: ["HUNK"],     // 可选：已知官方番号前缀，大写；不确定可 []
  titleKeywords: [],           // 可选：标题/文件名路由线索
};

export function createProvider(options = {}) {
  // options: { baseUrl?, delayMs?, fetchImpl?, timeoutMs?, cache? }
  return {
    info,
    supportsUrl(url),           // boolean
    async search(query, { limit = 8 } = {}),   // -> NormalizedWork[]
    async fetchDetail(ref),     // 详情 URL / externalId -> NormalizedWork
  };
}
```

NormalizedWork 字段沿用 `docs/CONTRACT.md`：`source, externalId, sourceUrl, code, title, originalTitle, plot, releaseDate, runtime, studio, label, series, director, rating, coverUrl, fanartUrl, sampleImages[], actors[{name}], tags[], raw{}`。

## 各源要点

### HUNK CHANNEL (`hunk_channel`)

- 官网首页是旧式入口页（`index2.php`）。先抓入口页与站内链接，找到作品搜索/列表/详情的真实路径。
- 可能使用表单 GET/POST、分页、编码（UTF-8/Shift_JIS）；如必须年龄确认 cookie，可带公开的成人确认 cookie，不绕过登录/CAPTCHA。
- 优先提取：番号、标题、演员、发行日、厂牌/系列、标签、简介、封面、样例图。
- 若某些作品需要会员登录才能看完整内容，只解析公开可见字段，不伪造；在报告说明。

### ACCEED (`acceed_official`)

- `https://acceed.jp/top_index.php` 返回完整公开首页；从首页找搜索表单、作品列表与详情。
- 解析番号、标题、演员、发行日、系列、标签、封面、样例图、简介。
- 注意站点编码/旧标签；完整详情可能需年龄确认（公开页面即可）。

### GAMES VIDEO / G@MES (`games_video`)

- `https://www.games-video.co.jp/dvd_index.php` 是公开 DVD 通贩目录；
- 找站内搜索/作品编号查询/详情页；提取番号、标题、演员、发行日、厂牌、封面、样例图、简介。
- 页面可能是 Shift_JIS 或 UTF-8 BOM，按实际 `charset`/字节检测解码。

### COAT (`coat_official`)

- 已验证 `http://www.coat.co.jp/` 可访问（约 95KB）；`https://www.coat.co.jp/` 证书异常，不要忽略证书错误。
- 找作品搜索/列表/详情链接；提取 COAT / COAT WEST / KURATATSU 等番号、标题、演员、系列、发行日、封面、样例图、简介。
- `supportsUrl` 接受 `http://` 与 `https://` 的 `coat.co.jp`/`www.coat.co.jp`；默认 baseUrl 用 HTTP。

### GVDB (`gvdb`)

- `https://md.gvdb.org/?s=<关键词>` 返回 WordPress 搜索结果，包含演员卡（`Name:` + `Works:` 列表）；按番号搜索能命中多位演员及作品。
- 允许两类查询：番号/别名（如 `COCODV546`、`KG532`、`PDR19`）与演员名；把卡片 `Works:` 中匹配查询的条目聚合为 NormalizedWork：
  - `externalId` 可用 `gvdb:<规范化番号>`；
  - `title` 去掉 `[番号]` 前缀与末尾 `(YYYY.MM)`；`releaseDate` 可规范为 `YYYY-MM-01`（只有年月时不要伪造具体日，或保留 `YYYY-MM`，遵循 NormalizedWork 注释；若只拿到年月可放 `raw.releaseMonth` 并把 `releaseDate` 设为 `null` 或月初，请自行说明并在测试固定）；
  - `actors` 从命中的演员卡 `Name:` 提取公开艺名；
  - `studio`/`label` 从 `Works:` 前的 `[ ... ]` 厂牌标记提取；`tags` 可放厂牌标签；
  - `coverUrl` 通常为空（GVDB 不要拿演员头像冒充作品封面）；`plot` 可为空；
  - 聚合不到真实条目时返回 `[]`，不编造。
- `search(query,{limit})`：请求 `?s=`，解析演员卡与 `Works:`，按查询相关性（番号精确/别名键/演员名）过滤并聚合；避免把搜索结果中不相关演员的作品混入。
- `fetchDetail(ref)`：接受 `externalId`（`gvdb:<code>`）或 `https://md.gvdb.org/?s=<code>` / 数字演员页 URL；对番号重新聚合返回作品；演员页 URL 可解析该页所有作品，若无法确定单一作品则抛清晰错误。`supportsUrl` 仅接受 `md.gvdb.org` / `gvdb.org`。
- 使用 `src/codes.js` 的 `codeMatchKeys`/`workCodeKeys` 做番号补零与 PDR↔KPAN 等别名判断。

## 测试要求

- 每个适配器至少 6 项离线测试：info/supportsUrl、搜索解析、详情字段、编码/实体/相对 URL、无结果/错误、限速/缓存或注入 fetch 的边界。
- Fixture 使用真实公开页面（可裁剪脚本/广告，但结构真实）；测试不得访问外网。
- 运行：`node --test --test-isolation=none tests/<name>.test.js`（沙箱禁止默认测试子进程隔离）。
- 完成后用 `getUniversalFetch` 对真实站点做一次小规模冒烟（少量查询），回报命中情况、失败原因、实际搜索与详情 URL 路由、建议 `codePrefixes`。
- 不新增 npm 依赖、不 git commit、不改 scope 外文件。
