# GVScraper 内部契约（Provider / 数据 / 模块边界）

本文件是团队并行开发的接口约定。运行时零第三方依赖，要求 Node.js >= 22.5（使用内置 `node:sqlite` 与全局 `fetch`）。

## 1. 目录与写入边界

```text
gvscraper/
├─ src/
│  ├─ server.js          入口：启动 HTTP、打开浏览器
│  ├─ app.js             路由 + 静态文件 + API 组装
│  ├─ config.js          路径与默认设置
│  ├─ db.js              SQLite schema / 查询助手
│  ├─ scan.js            媒体目录扫描与文件解析落库
│  ├─ match.js           候选评分与去重
│  ├─ merge.js           同作品跨来源元数据补全（仅补缺口，不覆盖官方已有字段）
│  ├─ export.js          NFO / 封面 / 备份回滚
│  ├─ organize.js        重命名模板 / 移动与独立文件夹目标计算 / 新番号优先
│  ├─ parts.js           多部影片分部识别 / 标题剥离 / 自动分部后缀
│  ├─ localize.js / tag-glossary.js
│  │                      标签本地汉化引擎与日→中词典
│  ├─ images.js          来源默认/占位封面图识别与清洗
│  ├─ fs-picker.js       系统原生目录选择窗口（媒体目录/移动目标路径选择）
│  ├─ open-path.js       用系统默认程序打开影片文件/所在文件夹
│  ├─ pipeline.js        搜索、选择、批量任务
│  ├─ http.js            限速 HTTP 客户端（供主流程与 provider 使用）
│  ├─ codes.js           番号归一、PDR↔KPAN 等别名键与查询变体
│  ├─ providers/
│  │  ├─ index.js        Provider 注册表
│  │  ├─ gvwiki.js       gvwiki 适配器
│  │  └─ kocompany.js    KO VIDEO 适配器
│  └─ web/
│     ├─ index.html      SPA 壳
│     ├─ styles.css      全部样式
│     └─ app.js          前端逻辑
├─ tests/
│  ├─ *.test.js
│  └─ fixtures/          HTML fixture
└─ docs/
```

并行写入范围：

- `gvwiki-dev`：`src/providers/gvwiki.js`、`tests/gvwiki.test.js`、`tests/fixtures/gvwiki/`
- `ko-dev`：`src/providers/kocompany.js`、`tests/kocompany.test.js`、`tests/fixtures/ko/`
- `ui-dev`：`src/web/index.html`、`src/web/styles.css`、`src/web/app.js`
- Lead：其余全部文件（`docs/`、`package.json`、`src/*.js`、`src/providers/index.js`、其余 tests）

不要修改别人 scope 内的文件，不要在项目里创建 git commit。

## 2. Provider 接口

每个 provider 文件导出：

```js
export const info = {
  id: "gvwiki",                 // 小写、稳定
  name: "GV WiKi",              // 界面显示名
  homepage: "https://www.gvwiki.com/",
  description: "…",
  mode: "按需查询",
  hosts: ["www.gvwiki.com", "gvwiki.com"]
};

export function createProvider(options = {}) {
  // options: { baseUrl?, delayMs?, fetchImpl?, userAgent?, cache? }
  return {
    info,
    supportsUrl(url) {},        // boolean，仅接受本来源域名
    async search(query, { limit = 8 } = {}) {},   // -> NormalizedWork[]
    async fetchDetail(ref) {},  // ref: 详情 URL 或 externalId；-> NormalizedWork
  };
}
```

可选：`search` 返回前已补全详情；也可仅返回足够线索，但字段必须符合 `NormalizedWork`，`fetchDetail` 必须能接受 `search` 返回的 `sourceUrl` / `externalId`。

### NormalizedWork

```js
{
  source: "gvwiki",            // 必填，等于 info.id
  externalId: "WwrKevV",       // 必填，站内唯一 ID（KO 为 product_code）
  sourceUrl: "https://…",      // 必填，绝对 URL
  code: "KG532",               // 作品编号，大写，去掉 _DVD 等销售后缀；没有则 ""
  title: "DGS -男子学園スポーツ特待生-", // 必填，原始标题（展示与比较用）
  originalTitle: "…",          // 可选，一般同 title
  plot: "…",                   // 可选，纯文本，保留换行
  releaseDate: "2027-01-08",   // 可选，YYYY-MM-DD 或 null
  runtime: 180,                // 可选，分钟整数或 null
  studio: "KO-VIDEO",          // 可选，厂牌/公司
  label: "裸王-RAOH-",         // 可选，子厂牌
  series: "Raoh",              // 可选
  director: "",                // 可选
  rating: 4.5,                 // 可选，0~5；百分制自行换算
  coverUrl: "https://…",       // 可选，绝对 URL；主封面优先
  fanartUrl: "https://…",      // 可选，横图/剧照
  sampleImages: ["https://…"], // 可选
  actors: [{ name: "敦貴" }],  // 可选，只存公开艺名
  tags: ["筋肉・ガチムチ"],     // 可选
  raw: { ... }                 // 可选，小体积原始关键字段，便于排查
}
```

约定：

- 所有 URL 用 `new URL(path, baseUrl).href` 转绝对地址。
- 文本解码 HTML 实体、去除首尾空白、合并多余空格；`plot` 保留段落换行。
- 不得返回虚构作品或虚构字段；抓不到就留空。
- 礼貌限速：同一 provider 实例内串行，请求间至少 `delayMs`（默认 900ms）。不要并发抓取。
- gvwiki 的搜索表单是 POST + CSRF（先 GET `/search` 拿 cookie 与 hidden token），结果页为服务端渲染卡片，需再取详情。不要做全站批量抓取，只按用户关键词按需查询。
- KO VIDEO 为 EC-CUBE 风格服务端页面：`GET /products/list.php?name=<关键词>`，详情 `GET /products/detail.php?product_code=<code>`。
- 仅使用公开页面，不处理登录、验证码、付费内容。
- 代码注释简明；不新增 npm 依赖；不写 git commit。

## 3. 核心文件状态机

`files.match_status`：

```text
unmatched → candidates → ready → applied
                ↓          ↓
             ignored    unmatched（重置）
任意阶段出错可为 error（本轮扫描/搜索失败时记录，可重试）
```

- `unmatched`：新扫描或重置。
- `candidates`：已搜索到候选，但最高分不足自动选中阈值，或用户尚未选择。
- `ready`：用户已选择候选（或高置信自动选中），可应用；尚未写文件。
- `applied`：NFO/封面已写入，文件记录保存输出路径。
- `ignored`：用户忽略。

## 4. 测试与运行

- 统一用 `node --test tests/*.test.js`。
- 单元测试不得访问真实网络；provider 测试用本地 fixture + mock fetch（或注入 fetchImpl）。
- 测试 fixture 保留原始 HTML（可裁剪无关广告/脚本，但结构必须真实）。
