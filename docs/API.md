# GVScraper HTTP API

基址：`http://127.0.0.1:8765`。除静态资源外全部返回 `application/json; charset=utf-8`。
错误统一：HTTP 4xx/5xx + `{ "error": { "code": "…", "message": "中文说明" } }`。

## 1. 静态与健康检查

- `GET /` → `src/web/index.html`
- `GET /styles.css`、`GET /app.js` → 对应静态文件
- `GET /api/health` → `{ ok: true, version: "1.0.0", node: "v26…", dataDir: "…" }`

## 2. 概览与设置

### `GET /api/dashboard`
```json
{
  "stats": {
    "totalFiles": 12, "unmatched": 3, "candidates": 2, "ready": 4,
    "applied": 2, "ignored": 1, "errors": 0, "works": 2, "actors": 5
  },
  "recentJobs": [Job],
  "providers": [{"id":"gvwiki","name":"GV WiKi","enabled":true,"mode":"按需查询","kind":"database","codePrefixes":[],"titleKeywords":[],"homepage":"…","description":"…"}],
  "dataDir": "E:\\…\\data"
}
```

### `GET /api/settings`
```json
{
  "settings": {
    "providers": {
      "gvwiki": { "enabled": true },
      "kocompany": { "enabled": true }
    },
    "providerGroups": {
      "japan": { "enabled": true }
    },
    "requestDelayMs": 900,
    "gvwikiSearchIntervalMs": 8000,
    "minAutoScore": 0.90,
    "downloadPoster": true,
    "downloadFanart": false,
    "translateTags": true,
    "renameEnabled": false,
    "renameTemplate": "{code} - {title}{partSuffix}",
    "renameMaxLength": 150,
    "stripTitlePromotions": true,
    "moveEnabled": false,
    "moveToDir": "",
    "folderPerWork": false,
    "folderTemplate": "{code} {title}",
    "folderGroupBy": "none"
  },
  "providers": [{"id":"…","name":"…","enabled":true,"group":"japan","groupName":"日本厂商","mode":"…","kind":"official|database|distributor","codePrefixes":["…"],"titleKeywords":["…"],"homepage":"…","description":"…"}],
  "groups": [{"id":"japan","name":"日本厂商","enabled":true}]
}
```

### `PUT /api/settings`
请求体为部分设置（深合并到 `providers[id]` / `providerGroups[id]`）。返回同 `GET /api/settings`。`providerGroups.japan.enabled=false` 只关闭「日本厂商」总开关，不会改写 `providers` 中各来源的独立开关；搜索时会同时检查来源开关与所属分组总开关。校验：`requestDelayMs` 300–5000；`gvwikiSearchIntervalMs` 3000–30000；`renameMaxLength` 20–200（重命名主体字符数，不含扩展名）；`stripTitlePromotions` 为布尔值（默认 true，去除重命名/文件夹 `{title}` 中的宣传与画质标签）；`minAutoScore` 0.5–1；启用 `renameEnabled`/`folderPerWork` 时对应模板不能为空；启用 `moveEnabled` 时 `moveToDir` 不能为空；`folderGroupBy` 只能是 `none` / `label` / `studio` / `codeSeries`，可独立于 `folderPerWork` 启用。

`folderGroupBy` 会在作品文件夹之上再建一级：`label` 优先用 `label`、缺失回退 `studio`；`studio` 用制作商；`codeSeries` 取新番号字母前缀（`KPAN019 → KPAN`、`BR-099 → BR`、`JUSTICE5TH18 → JUSTICE`）；缺失时分别回退为 `未分类厂牌` / `未分类制作商` / `未分类系列`。

整理模板变量：`{code}`/`{newcode}`（新番号优先，PDR↔KPAN 等别名取现行新番号）、`{sourcecode}`（来源原番号）、`{title}`、`{originalTitle}`、`{actors}`（`、` 分隔）、`{actor}`（首位演员）、`{studio}`、`{label}`、`{series}`、`{date}`、`{year}`、`{runtime}`、`{rating}`；分部变量：`{part}`、`{partLabel}`、`{partTotal}`、`{partOf}`、`{partSuffix}`（自动 ` - 第1部`，无分部时为空）；其他文字/标点原样保留，Windows 非法字符替换为空格。

`translateTags`（默认 `true`）：读取候选/作品与写入 NFO 时，将标签按内置本地词典（`src/tag-glossary.js`）汉化为简体中文，不联网。数据库仍保留来源原文；关闭后 API 返回原文标签。支持 `〜フェチ → 〜恋物癖`、`〜好き → 喜欢〜` 等后缀规则。

当前内置来源（22 个）：`hunk_channel`、`games_video`、`acceed_official`、`coat_official`、`japan_pictures`（默认关闭）、`field1`、`bravo_works`、`boy_studio`、`str8boys`、`exfeed`、`mensrush`、`ns_ch`、`onacolle`、`justice`、`kaimeikan`、`kocompany`、`kotube`、`surugaya`（默认关闭，Cloudflare 403）、`mandarake`、`inmu_wiki`、`gvwiki`、`gvdb`。`POST /api/files/:id/search` 会按番号前缀路由到对应官网 + 通用来源；显式手动输入非番号关键词时查询全部启用来源。ONA COLLE 仅标题关键词来源、无番号路由，自动获取年龄确认 Cookie，并支持 `/video/<id>` URL 导入；Mandarake 仅标题关键词来源、无番号路由；Surugaya 与 Men's Rush 为分销/配信补全来源。KO TUBE 仅标题搜索 + URL 导入，路由前缀 `KT`；STR8 BOYS 同时由 HUNK CHANNEL 代销（`SB` 前缀与标题关键词），并提供 `str8boys` 官方源（`str8boys2023.com`，Cookie `AGEAUTH=1`，`/Store/detail.php?did=` URL 导入）。Men's Rush 支持 `BOB`；BOY STUDIO 支持 `BOY`，并提供 `/videos/<id>/` URL 导入；淫夢Wiki 为通用数据库来源。

封面字段（`coverUrl`/`fanartUrl`/`sampleImages`）会过滤来源默认占位图（GV WiKi `no-image.webp`、`noimage`、`placeholder`、`nowprinting`、`blank`、`loading` 等）；缺封面时可为空，并由同作品其他来源候选补全。已有作品记录中的占位封面在读取 API 与写入 NFO/下载图片时同样被忽略。

## 3. 媒体目录与扫描

### `GET /api/roots`
```json
{ "roots": [{ "id": 1, "path": "D:\\GV", "exists": true, "videoCount": 12, "lastScanAt": "2026-…", "createdAt": "…" }] }
```

### `POST /api/roots`  `{ "path": "D:\\GV" }`
成功 201 → `{ "root": Root }`；路径不存在/不是目录 → 400。
只保存目录，不移动/删除媒体文件。

### `POST /api/fs/pick-directory`  `{ "initialPath": "D:\\GV" }`
调用**操作系统原生目录选择窗口**（Windows 为系统文件夹选择框，macOS 使用 `osascript choose folder`，Linux 使用 `zenity`/`kdialog`）。浏览器端不再内置目录列表。
```json
{ "canceled": false, "path": "D:\\GV" }
```
取消时返回 `{ "canceled": true, "path": null }`。同一时间只允许一个系统选择窗口打开（否则 409）；系统选择器不可用或执行失败 → 500/501。界面「添加媒体目录」和「移动目标目录」的「选择目录…」使用此接口；选中后填回输入框，手动输入仍保留。请求可能因用户停留而较久，前端超时设为 5 分钟。

### `DELETE /api/roots/:id`
→ `{ "ok": true }`，仅移除索引记录，不碰磁盘文件。

### `POST /api/scan`  `{ "rootId": 1 }`（`rootId` 可省略 = 全部）
→ 202 `{ "job": Job }`。后台任务类型 `scan`。

## 4. 文件库

### `GET /api/files?status=&q=&rootId=&cover=&limit=50&offset=0`
- `status`: `unmatched|candidates|ready|applied|ignored|error|all`，默认 `all`；也接受逗号分隔。
- `q`: 文件名/编号/标题/演员模糊过滤。
- `cover`: `missing|present`；`missing` 表示既没有本地海报，也没有已选作品的封面 URL；`present` 为相反条件。可与 `status`、`rootId` 组合。
- 返回 `{ total, limit, offset, files: [FileSummary] }`，默认按更新时间倒序。

`FileSummary`：
```json
{
  "id": 1, "filename": "[KG532] DGS…mp4", "path": "D:\\GV\\…", "dir": "D:\\GV",
  "ext": ".mp4", "size": 123, "code": "KG532", "parsedTitle": "DGS…", "parsedActors": [],
  "status": "candidates", "confidence": 0.93, "candidateCount": 4, "error": null,
  "nfoWritten": false, "posterWritten": false, "localPosterUrl": null,
  "work": null,
  "updatedAt": "…", "scannedAt": "…"
}
```
`work` 在已选定时为 `{ id, code, title, originalTitle, releaseDate, studio, label, actors:[{name}], tags:[…], coverUrl, sourceName, localPosterUrl }`，否则 `null`。

### `GET /api/files/:id`
→ `{ "file": FileSummary, "candidates": [ScoredCandidate], "work": WorkFull|null, "nfoPreview": "…|null" }`

`ScoredCandidate` = `NormalizedWork` + `{ score: 0.93, reasons: ["编号一致", "标题相似 92%"] }`。

### `POST /api/files/:id/search`  `{ "query": "可选；缺省用编号/标题", "force": false }`
同步执行全部启用来源的搜索、评分、去重与落库，返回同 `GET /api/files/:id`。若已有候选且 `force` 不为 true 时仍重新搜索。单个来源失败不影响其他来源，错误信息放 `file.error`。耗时可能 5–20 秒，前端须显示加载态并允许超时提示。若来源返回人机验证/Cloudflare/429/503 等拦截，响应额外带 `verification: [{ source, sourceName, status, message, url }]`；批量 `search` 任务对应字段累积到 `Job.verification`，前端据此弹窗提示用户完成验证或稍后重试。

评分优先级：文件名存在实质标题时，标题权重高于番号（同时有番号时标题 0.80、番号 0.15；无番号时标题 0.85）；标题相似但编号不同的候选可以压过编号相同但标题冲突的候选，后者会被降权甚至过滤。只有文件名仅有番号时才以番号 0.90 为主权重自动确认；无编号的标题匹配仍只作为候选，不自动确认。

检索性能：每个来源一次搜索最多请求 6 条候选；来源实例共享 TTL 缓存（搜索/详情 10 分钟，最多 500 条/来源），重复搜索/上下部可复用。官方来源会优先尝试现行 K 前缀查询，再回退旧前缀；标题回退仍排在代码变体之后。CAPY / カピバラワークス 的 `KPP` 系列使用 4 位补零，`KPP-344` 会同时尝试 `KPP0344` 与 `KPP344`；该系列代销于 HUNK CHANNEL，KPP 前缀会路由到 HUNK + GV WiKi/GVDB，标题关键词 `カピバラワークス / Capybara / CAPY` 同样命中 HUNK。

GV WiKi 搜索节流：`settings.gvwikiSearchIntervalMs`（默认 `8000`，范围 3000–30000）控制两次 GV WiKi 搜索的最小间隔，服务在跨搜索范围内预约排队；识别到站点「検索回数/上限に達」等限流页时抛出明确错误并进入来源熔断，不会伪装成“无结果”。

番号纠错二次刮削：首轮搜索后若当前候选都没有可用封面，且 GVDB / GV WiKi 候选给出了番号，只有满足以下任一条件才会用发现的番号重新路由搜索官方厂商来源：① 文件名番号错误或缺失（发现的番号与文件名番号不等价）；② 官方厂商页面首轮搜索无结果；③ GV 来源给出了与文件名不同的交叉番号（如 CAPY-1005 → KPP-1006 + CAPY-1005）。文件名番号正确且厂商已有结果时不重复请求。二次结果并入候选评分、自动选中与跨来源封面补全；搜索活动记录的 `detail.secondaryScrape` 保存触发原因、使用的番号与命中数量。

### `POST /api/files/:id/select`  `{ "candidateIndex": 0 }`
选定候选 → 状态 `ready`，返回 `GET /api/files/:id` 同结构。越界返回 400。

### `POST /api/files/:id/reset`
清空候选与匹配，状态回 `unmatched`；不删除已写入的 NFO/图片（若已 applied 仍保留输出记录，直到重新应用）。返回同详情。

### `POST /api/files/reset`  `{ "fileIds": [1,2,3] }`
批量重置：清空所选文件的候选列表、作品引用和匹配状态，状态回 `unmatched`；不删除已写入的 NFO/图片。返回 `{ "ok": true, "reset": 3, "fileIds": [1,2,3] }`，并记录一条 `reset` 操作。前端批量重置按钮会先弹出二次确认。

### `POST /api/files/:id/ignore`
→ 状态 `ignored`，返回同详情。

### `POST /api/files/:id/open`  `{ "target": "file" | "folder" }`
用系统默认程序直接打开当前影片文件，或打开影片所在文件夹。Windows 通过 PowerShell `ProcessStartInfo` 以 ShellExecute 启动（路径经环境变量传递，不拼接命令字符串）；macOS 使用 `open`，Linux 使用 `xdg-open`。只使用数据库中的影片路径，不接受任意路径参数。成功返回 `{ "ok": true, "target": "file|folder", "path": "…" }`；影片或文件夹不存在 → 409；非法 target → 400；系统缺少打开程序 → 501。接口只等待打开程序成功拉起，不等待播放器/资源管理器退出。

### `POST /api/files/:id/apply`  `{ "downloadPoster": true, "downloadFanart": false, "writeNfo": true }`
同步应用单个文件（必须已 `ready`，`applied` 可重新应用）。默认采用设置中的重命名/移动/独立文件夹选项；请求体也可临时覆盖同名布尔/字符串字段。返回：
```json
{ "ok": true, "file": FileSummary, "work": WorkFull,
  "outputs": { "nfoPath": "…|null", "posterPath": "…|null", "fanartPath": "…|null" },
  "backupDir": "…|null", "warnings": [],
  "organization": { "previousPath": "…", "targetPath": "…", "moved": true, "renamed": true, "folderName": "KPAN019 赤い糸", "groupName": "PANDORA", "videoChanged": true } }
```
启用重命名时，NFO/封面/剧照与视频共用最终文件名；启用移动或独立文件夹时，它们一起进入目标目录/作品文件夹。目标重名自动追加 ` (2)`；目标目录不在已有媒体目录时自动加入根目录索引。重命名模板中的新番号优先：例如来源番号 `PDR19` 且 `raw.codes` 含 `KPAN019` 时，NFO `<num>` 与 `{code}` 使用 `KPAN019`。

多部影片：`FileSummary.part` 返回 `{ index, total, label, short, kind, raw } | null`；分部标记会从 `parsedTitle` 与标题比较中剥离。重命名模板未包含任何分部变量时，目标文件名会自动追加 ` - 第1部` 等后缀，上下部进入同一作品文件夹也不会互相覆盖；若 `folderTemplate` 使用 `{partLabel}`，则每部单独成夹。

启用 `folderGroupBy` 且 `folderPerWork` 时，目标路径为 `基准目录/<分组>/<作品文件夹>/<影片>`；只启用 `folderGroupBy`、不启用 `folderPerWork` 时，目标路径为 `基准目录/<分组>/<影片>`。若启用移动，基准目录为 `moveToDir`，否则为当前影片目录。已有旧式 `基准目录/<作品文件夹>` 结构会在重新应用时迁移进新分组；已在对应分组/作品文件夹内的文件保持幂等。切换分组方式（如 `label → codeSeries`）后重新应用，会移动文件并重新归档 NFO/封面/剧照。

### `POST /api/apply`  `{ "fileIds": [1,2,3], "downloadPoster": true, "downloadFanart": false, "writeNfo": true, "minConfidence": 0.9 }`
→ 202 `{ "job": Job }`；只处理状态为 `ready` 或 `applied` 的 ID，其余计入 `failed`。后台任务类型 `apply`。可选 `minConfidence`（0–1）只应用置信度不低于该比例的文件；低于阈值的文件计入 `skipped`，保持原状态、不写入任何输出，任务结果 `result.skippedIds` 列出被跳过 ID。

### `POST /api/search`  `{ "fileIds": [1,2,3], "query": "可选" }`
→ 202 `{ "job": Job }`；启动**服务端后台批量抓取任务**（类型 `search`）。逐个文件执行搜索、评分与候选落库；`ready` / `applied` / `ignored` 状态的文件计入 `skipped`，不会覆盖用户决定。任务由服务端 `jobChain` 持续执行，网页刷新/关闭不会中断；刷新后通过 `GET /api/jobs` 可恢复进度。`currentFileId` 指向当前处理文件，`errors` 记录失败文件。

### `POST /api/covers/retry`  `{ "fileIds": [1,2,3] }`（可选）
→ 202 `{ "job": Job }`，后台任务类型 `cover`。只处理状态为 `applied` 且关联作品缺失封面 URL 或本地海报缺失的影片；省略 `fileIds` 时扫描全部已应用影片。对无封面作品按同作品番号/标题重新路由搜索（GV WiKi 搜索仍遵守间隔限制），只补齐缺失的 `coverUrl` / `fanartUrl` / `sampleImages`，然后按当前路径下载 poster 并补写 NFO；不重命名、不移动、不改变来源/番号/标题。搜索不到封面计入 `skipped`；报错或海报下载失败计入 `failed`，原文件状态保持不变。

### `POST /api/cleanup`
→ 202 `{ "job": Job }`；启动后台任务类型 `cleanup`。递归扫描所有已添加媒体目录，删除没有同目录对应视频、且未被文件库 `path` / `nfo_path` / `poster_path` / `fanart_path` 引用的 `.nfo`、`-poster.*`、`-fanart.*` 文件；随后递归删除这些媒体目录内的空文件夹，不删除媒体根目录。不会删除视频；任务结果记录扫描目录数、文件删除/失败数量、空文件夹删除/失败数量、释放字节数、`removedFiles` 与 `removedFolderPaths`（各最多 200 条）。

### `POST /api/import/url`  `{ "url": "https://…", "fileId": 1 }`
按域名匹配启用中的 provider，抓取详情并作为一个候选并入该文件（不自动选中），返回 `{ "candidate": ScoredCandidate }`。`fileId` 可省略：此时只解析返回候选，不落库。非法/不支持 URL → 400。

## 5. 作品库与任务

- `GET /api/works?q=&limit=50&offset=0` → `{ total, works: [WorkFull] }`；`WorkFull` = 已选作品元数据 + `{ id, fileCount, localPosterUrl, files:[{id,filename,status}] }`。
- `GET /api/jobs?limit=20` → `{ jobs: [Job] }`，新→旧。
- `GET /api/jobs/:id` → `Job`。
- `POST /api/jobs/:id/cancel` → `{ job }`（协作式取消，置标志位；当前文件处理完停止）。
- `GET /api/activity?limit=20` → `{ activity: [{ id, type, message, fileId, createdAt, detail }] }`。

`Job`：
```json
{
  "id": "job_ab12cd34", "type": "scan|apply|cover|search|cleanup", "status": "running|done|failed|cancelled",
  "total": 20, "processed": 4, "succeeded": 3, "failed": 1, "skipped": 0,
  "minConfidence": 0.9,
  "current": "正在处理 xxx.mp4", "message": "…", "errors": [{"fileId":1,"filename":"…","message":"…"}],
  "startedAt": "ISO", "finishedAt": null, "result": null
}
```

## 6. 图片

### `GET /api/image?url=<enc>`
代理并缓存远端候选封面/剧照，仅允许 provider `hosts` 内的 http(s) URL；设置 `Referer` 为来源站点，限制 12MB，返回原始 bytes 与 Content-Type，带内存/磁盘缓存。失败返回 404/502 JSON 或占位；前端 `onerror` 显示占位图。

### `GET /api/poster/:fileId`
返回已写入本地的 poster；未写入 404。`localPosterUrl` 即此路径。

## 7. 示例流程

1. 首次打开 `GET /api/dashboard` 与 `GET /api/roots`。
2. 添加目录 `POST /api/roots` → `POST /api/scan` → 轮询 `GET /api/jobs/:id` 至 `done` → 刷新 `GET /api/files`。
3. 文件行「搜索候选」→ `POST /api/files/:id/search`。
4. 抽屉显示候选，点「选用」→ `POST /api/files/:id/select`。
5. 抽屉显示 NFO 预览，点「应用」→ `POST /api/files/:id/apply`。
6. 列表多选 ready 文件 →「批量应用」→ 在弹窗选择最低置信度（0–100%）→ `POST /api/apply` 携带 `minConfidence` → 轮询任务 → 刷新。
7. 候选都未命中时，在抽屉粘贴 gvwiki/KO 详情页 URL → `POST /api/import/url`。

## 8. GUI 信息架构（ui-dev 自主设计视觉，但需覆盖）

- 左侧固定导航 + 底部数据目录/版本：概览、文件库、作品库、设置。
- 顶部/概览：统计卡片、添加媒体目录、扫描按钮、批量抓取按钮、最近任务、最近操作。
- 文件库：状态筛选 tab（全部/待匹配/待确认/可应用/已完成/已忽略/错误）、搜索框、多选、按状态启用的批量操作、任务进度条。
- 文件详情抽屉：封面、本地解析信息、候选卡片（来源徽标、置信度、演员/标签/简介、选用按钮、原站链接）、NFO 预览、应用按钮、忽略/重置、手动 URL 导入。
- 设置：每个来源开关与说明、请求间隔、自动选中阈值、默认下载封面/剧照。
- 作品库：已刮削作品卡片/表格 + 搜索。
- 全中文，成人向但专业克制；深色电影资料库质感，响应式；无第三方 CDN/字体/图标库，图标用内联 SVG，封面无图时用渐变占位。`app.js` 为原生 ES 模块，无构建步骤。
- 注意转义：所有后端文本用 `textContent` 或转义函数插入，禁止把网页/文件名原文直接拼进 `innerHTML`。图片路径/URL 用 `encodeURIComponent`。
