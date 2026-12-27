# GVScraper 独立 QA 审计报告

- 审计日期：2026-12-26（Asia/Shanghai）
- 审计范围：`README.md`、`docs/API.md`、`docs/CONTRACT.md`，`src/` 全部后端与 provider 代码，`src/web/app.js` 的转义/CSP/API 调用/关键状态流（静态审查），以及离线测试。
- 审计边界：不修改产品代码；只新增 `tests/qa_audit.test.js` 与本报告。所有测试仅使用系统临时目录、本地回环 HTTP 和仓库自带 fixture；不访问外网、不启动浏览器、不读取真实用户数据、不新增依赖、不提交 git。
- 最终验证快照（SHA-256 前 12 位 / 最后修改时间）：`service.js` 2294E967E8B3 21:28:34、`db.js` 732C3B4444AE 21:12:59、`scan.js` A2757E76C11A 21:15:28、`export.js` 580E1557C29B 21:15:40、`app.js` F8A49BCFA57A 21:15:51、`http.js` C9080E35B8D4 20:53:34、`providers/gvwiki.js` 28860E6D3E80 20:58:06、`providers/kocompany.js` 3FD6D4FA0EC7 20:58:05、`web/app.js` AD33F6C9DD41 21:13:48、`web/index.html` E69E36909DAD 20:57:20。
- 说明：审计期间产品代码由 lead 并行更新，下述缺陷修复均发生在本次审计窗口内（21:12–21:28）；本报告状态以 21:28 之后的最终复测为准。

## 1. 结论摘要

本轮共确认 **9 个缺陷（BUG-01~09）已全部修复并验证通过**，并全部转为常驻回归（`QA-REG（原 BUG-xx，审计期间已修复）`）；没有未修复的功能性缺陷。另有 2 项低风险静态观察项（L-01、L-02）供收尾参考。

| 编号 | 严重级别 | 问题 | 状态 |
|---|---|---|---|
| BUG-01 | 中 | Windows 大小写重命名后重扫产生重复索引 | 已修复并验证（`scan.js:18,80-90,100`） |
| BUG-02 | 中 | 切换作品重应用/海报下载失败时沿用上一作品旧海报 | 已修复并验证（`export.js:187-221`、`service.js:568-585`） |
| BUG-03 | 中 | 多输出写入中途失败留下半写入状态 | 已修复并验证（`export.js:222-243` 回滚） |
| BUG-04 | 中 | `import/url` 把 `applied/ready/ignored` 文件降级并清空已选作品 | 已修复并验证（`service.js:719-731`）；search 路径同类问题由 BUG-09 一并修复 |
| BUG-05 | 中 | 写接口无来源/内容类型校验，跨源 `text/plain` 可触发写操作 | 已修复并验证（`app.js:29-75`） |
| BUG-06 | 低 | NFO 顶层 `<rating>` 输出 0–5，与 Kodi/Emby 的 0–10 约定不符 | 已修复并验证（`export.js:60-70`） |
| BUG-07 | 中低 | 概览 works/actors 统计包含孤儿作品 | 已修复并验证（`service.js` dashboard `EXISTS` 子查询） |
| BUG-08 | 低 | `select` 传 `candidateIndex: null` 静默选中第 0 个候选 | 已修复并验证（`service.js:560-564`） |
| BUG-09 | 中 | `POST /api/files/:id/search` 把 `applied` 文件降级为 `error/candidates/…` 并清空已选作品 | 已修复并验证（`service.js:496-499`） |
| L-01 | 低 | `workRowToPublic().localPosterUrl` 用作品 ID 拼 `/api/poster/<id>`，指向错误端点 | 未修复（当前被 Service 覆盖） |
| L-02 | 低 | 图片代理与 provider 重定向只校验首跳主机 | 未修复（静态审查，纵深防御） |

- **高/严重级别：0 项；功能性缺陷未修复：0 项。** 仅余 2 项低风险静态观察（L-01、L-02）。
- 全量测试（默认）：`node --test --test-isolation=none tests/*.test.js` → **48 tests / 48 pass / 0 fail / 0 skipped，exit 0**（35 个原有 + 13 个 QA 新增，全部常驻执行）。
- 开关模式复核：`$env:QA_SHOW_BUGS='1'; node --test --test-isolation=none tests/qa_audit.test.js` → **13 tests / 13 pass / 0 fail / 0 skipped，exit 0**（`QA_SHOW_BUGS` 已不再跳过任何用例）。

## 2. 已修复并验证的缺陷（BUG-01~08）

### BUG-01（中，已修复）Windows 大小写重命名后重扫留下两条索引

- 初次审查位置：`src/scan.js` 原第 79 行大小写敏感的 `WHERE path = ?`、原第 90-116 行更新时不写回 `path`、原第 155-160 行用 `existsSync(row.path)` 清理。
- 根因：`files.path` 为 BINARY 排序的 `UNIQUE`，Windows 文件系统大小写不敏感。仅改大小写的重命名查不到旧记录 → 插入新行；旧路径经 `existsSync` 仍存在 → 旧行不清理，同一物理文件出现两条索引，且旧行 `path` 永不更新。
- 复现与验证（`QA-REG（原 BUG-01…）`）：扫描 `[KG532] Case Rename Test.mp4` → 经临时名改为全小写 → 重扫 → `GET /api/files`。修复前 `total=2`；**修复后 `total=1`、ID 不变、`path` 更新为新值，测试通过**。
- 修复位置：`src/scan.js:18` 新增 `CASE_INSENSITIVE_PATHS`（win32/darwin）；`:80-90` 不区分大小写查重并在 stat 未变时刷新 `path/dir/filename/root_id`；`:100` 更新语句补写 `path`。
- 残留建议（低）：清理仍基于历史路径 `existsSync`（`src/scan.js:161-169`）；对大小写不敏感的网络共享（Linux SMB 客户端）可能仍不彻底，可改为按本轮枚举集合清理。

### BUG-02（中，已修复）切换作品重应用/海报下载失败时沿用旧海报

- 原位置：`src/export.js` 原 `effectivePoster = posterPath || row.poster_path || null`（`effectiveFanart` 同理）并据此写 `*_written`；`src/service.js` 原 `getFileDetail` 预览取 `row.poster_path`。
- 根因：把“本次未下载/下载失败”当作“保留上一作品的文件”，旧海报继续被登记为已写入并被 `/api/poster/:id`、NFO、`/api/works` 引用。
- 复现与验证（`QA-REG（原 BUG-02…）`）：候选 A 应用生成海报 → 改选 B 后 `apply {downloadPoster:false}`；再切换到 C 并让下载抛错。修复前 `posterWritten` 仍为 `true`、`localPosterUrl` 仍可用、NFO 仍引用旧图；**修复后 `posterWritten=false`、`localPosterUrl=null`、NFO 不再引用旧海报；下载失败时仅返回 warning 且不登记旧图，测试通过**。
- 修复方式：`src/export.js:187-199` 只把本次实际下载的产物加入写入清单；`:201-218` 扫描同 base 的 `-poster.*/-fanart.*` 与历史路径作为 `staleOutputs` 一并备份；`:219-221` `effectivePoster/effectiveFanart` 只取本次产物（失败/未启用即 `null`）；`:223-225` 归档后移除本次不需要的旧旁路文件。`src/service.js:568-585` 改选其他作品时清空旧输出引用与 `*_written`/`applied_at`。前端仍按现有流程刷新。

### BUG-03（中，已修复）多输出写入中途失败留下半写入状态

- 原位置：`src/export.js` 原 195-228 行（先备份、逐个 `atomicWrite`、全部完成后才更新 DB，无回滚）。
- 根因：多文件写入非原子；后续文件失败时前面已覆盖 NFO 留在磁盘，接口 500，DB 状态仍是 `ready`。
- 复现与验证（`QA-REG（原 BUG-03…）`）：故障注入仅让 `-poster.jpg` 的 `rename` 抛错，调用 `apply {downloadPoster:true}`。修复前：HTTP 500、NFO 已被覆盖、`status=ready`；**修复后：HTTP 500，NFO 被回滚为应用前状态（或不存在），`status` 仍为 `ready`，测试通过**。
- 修复方式：`src/export.js:222-243` 捕获写入异常后：删除本次新建且无备份的目标，并把所有有备份的目标从 `backupDir` 复制回原位置，再抛出原错误；DB 更新只在全部写入成功后执行（`:245-264`）。

### BUG-04（中，已修复：import/url 路径）`import/url` 把已应用文件降级并清空已选作品

- 原位置：`src/service.js` 原 695-700 行（无条件 `match_status='candidates', matched_work_id=NULL`）。`docs/API.md:112-113` 约定导入只是并入候选。
- 复现与验证（`QA-REG（原 BUG-04…）`）：选候选并应用（`applied`，NFO 已写）→ 用 stub `fetchImpl` 返回仓库 `tests/fixtures/gvwiki/detail_KG532.html`（离线）→ `POST /api/import/url`。修复前 `status='candidates'`、`work=null` 而 NFO 仍在；**修复后 `status` 保持 `applied`、已选作品保留、NFO 仍在，测试通过**。
- 修复方式：`src/service.js:719-731` 对 `ready/applied/ignored` 仅更新 `candidates_json` 与 `updated_at`，其他状态维持原逻辑。
- 关联：`searchFile` 的同类问题（曾残留为 BUG-09）已由 `src/service.js:496-499` 的守卫修复并通过回归。

### BUG-05（中，已修复）写接口缺少来源校验，跨源 `text/plain` 简单请求可触发写操作

- 原位置：`src/app.js` 原 `readJson` 不校验 `Content-Type`，`handler` 不校验 `Origin/Host`。
- 复现与验证（`QA-REG（原 BUG-05…）`）：带 `Content-Type: text/plain;charset=UTF-8`、`Origin: https://evil.example` 向 `/api/scan` POST `{"rootId":1}`。修复前 HTTP 202 并创建任务；**修复后 403 拒绝，测试通过**。
- 修复方式：`src/app.js:29-75` 新增 `assertSafeWrite`：写方法（POST/PUT/PATCH/DELETE）要求 `Host` 为回环（127.0.0.1/localhost/::1），`Sec-Fetch-Site: cross-site` 直接 403，`Origin`/`Referer` 若存在必须与 `Host` 同源，POST/PUT/PATCH 的 `Content-Type` 必须为 `application/json`（否则 415）。
- 说明：该防护在浏览器侧仍属 CSRF/纵深防御；`DELETE /api/roots` 无请求体但同样经过 Host/Origin/Referer 校验。

### BUG-06（低，已修复）NFO 顶层 `<rating>` 分制错误

- 原位置：`src/export.js:60-69` 将 0–5 原值同时写入顶层 `<rating>` 与 `<ratings><rating max="5">`。
- 修复与验证（`QA-REG（原 BUG-06…）`）：`src/export.js:61-70` 顶层输出 `ratingTen = round(rating*2*10)/10`（0–10），`<ratings>` 内保持 `max="5"` 与 0–5 原值。测试：`rating:4.5` → `<rating>9</rating>`、`<value>4.5</value>`，通过。

### BUG-07（中低，已修复）概览统计包含孤儿作品

- 原位置：`Service.dashboard()` 原 `SELECT COUNT(*) FROM works`。
- 修复与验证（`QA-REG（原 BUG-07…）`）：`src/service.js:734-747` 为 works 与 actors 查询加上 `EXISTS (SELECT 1 FROM files f WHERE f.matched_work_id = w.id)`。测试：选候选后 works=1；对文件 `reset` 后 `/api/works.total=0` 且 `dashboard.stats.works=0`、`actors=0`，通过。

### BUG-08（低，已修复）`candidateIndex: null` 被当成 0 号候选

- 原位置：`src/service.js` 原 551 行 `Number(candidateIndex)` + `Number.isInteger`，`Number(null)===0`。
- 修复与验证（`QA-REG（原 BUG-08…）`）：`src/service.js:560-564` 先要求 `typeof candidateIndex === "number"` 且为整数。测试：传 `null` → 修复前 200 选中 `AAA111`；**修复后 400「候选序号无效」，通过**。

### BUG-09（中，已修复）`POST /api/files/:id/search` 把已应用文件降级并清空已选作品

- 原位置：`src/service.js` 原 `searchFile`（`UPDATE ... match_status = ?, matched_work_id = ?` 对所有状态无条件覆盖）；对照已修复的 `importUrl` 守卫 `src/service.js:719-731`；前端门槛 `src/web/app.js:47-48`（搜索/导入仅限 `unmatched,candidates,error`）。
- 根因：`searchFile` 以新搜索结果覆盖文件状态与作品引用，不区分 `applied/ready/ignored`；来源全部失败时落到 `error` 并清空 `matched_work_id`，而 `nfo_written`/`nfo_path` 与磁盘上的 NFO/海报仍保留，`/api/works` 不再关联该文件。
- 复现（测试，现为 `QA-REG（原 BUG-09…）`）：扫描 `[KG532] search after apply.mp4` → 选候选 → 应用（`applied`，NFO 已写）→ 用 stub `fetchImpl` 让所有来源离线失败 → `POST /api/files/:id/search {force:true}`。**修复前**：HTTP 200，`file.status='error'`、`work=null`，而 NFO 文件仍在磁盘；**修复后**：HTTP 200，`status` 仍为 `applied`、`work.externalId='WwrKevV'`、NFO 仍在，且不发起来源请求，测试通过。
- 修复方式（21:28:34）：`src/service.js:496-499` 在 `searchFile` 入口对 `ready/applied/ignored` 直接 `return this.getFileDetail(row.id)`，不请求来源、不改写状态/作品/输出。需要重新搜索时先 `reset`。
- 影响（修复前）：通过 API/脚本重新搜索已应用文件会静默降级（有候选时变为 `candidates`/`ready` 并可能自动改选），作品库/统计与磁盘产物不一致；GUI 正常路径本来就不会触发。
- 建议（后续）：若产品需要“保持已选但刷新候选”，可增加显式参数（如 `replaceSelection:true`），默认行为保持现状。

## 3. 尚未修复的低风险静态观察项

### L-01（低，静态审查）`workRowToPublic().localPosterUrl` 指向错误端点

- 位置：`src/db.js:141`：`localPosterUrl: row.poster_path ? "/api/poster/" + row.id : null`，这里的 `row.id` 是 works 表 ID，而 `/api/poster/:fileId` 接收 files 表 ID。
- 现状：`service.listWorks()`（`src/service.js:720` 一带）、`getFileDetail()`（`src/service.js:435`）都会显式覆盖该字段，当前 API 输出正确；未来任何直接暴露 `workRowToPublic`/`store.getWork` 的代码会得到 404 的封面地址。
- 建议：该层不生成 URL（返回 `null` 或 `hasLocalPoster`），由 Service 用真实文件 ID 填充。

### L-02（低，静态审查，纵深防御）图片代理与 provider 重定向只校验首跳主机

- 位置：`src/app.js:168-204`（`/api/image` 仅校验初始 URL 主机 `hostAllowed`，随后 `service.http.buffer` 未传入 `redirect` 限制）；`src/http.js:36,49,94`（`redirect` 默认 `"follow"`，未校验 `response.url` 主机或内网地址）；`src/providers/gvwiki.js:738-786`（手动跟随重定向只校验协议，见 `:769`）；`src/providers/kocompany.js:645-654`（`redirect:"follow"`）。
- 风险：若允许的来源主机出现开放重定向或被控制，请求会被带到任意主机/内网地址（`/api/image` 会先读取响应体再检查 `image/*`，存在盲 SSRF 面）；返回内容仅在 `image/*` 且非 SVG 时回传，`nosniff` 下直接 XSS 风险低。未做动态复现（需控制来源域 DNS/重定向），列为纵深防御项。
- 建议：对 `response.url`/每一跳重定向重新做主机白名单校验并拒绝私网/回环/链路本地 IP 与非常见端口；图片代理关闭自动重定向或逐跳校验；`PoliteHttp.buffer` 返回并校验 `finalUrl`。

## 4. 已通过的检查项

- **原有测试 35 项全部通过**：文件名解析、评分、NFO 转义、扫描→导出→备份闭环、HTTP API 主流程，以及 GV WiKi / KO VIDEO 两个 provider 的解析、CSRF 重试、URL 白名单、错误路径、串行限速（至少 delayMs，默认 900ms 验证通过）与缓存隔离。
- **CSP/安全头**（`QA-PASS` + `src/app.js` 静态响应）：`default-src 'self'; script-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'`，无 `unsafe-inline` 脚本；`X-Content-Type-Options: nosniff`、`Referrer-Policy: no-referrer`、`X-Frame-Options: DENY`。
- **前端 XSS 防护**（静态审查 + 测试）：`src/web/app.js` 未出现 `innerHTML/outerHTML/insertAdjacentHTML/document.write/eval/new Function/srcdoc`；`el()` 用 `textContent`/`createTextNode` 写文本、`setAttribute` 写属性；外链经 `safeHttpUrl()` 仅放行 http(s)，封面经 `apiImageUrl()`/`localPosterSrc()` 限制；`index.html` 无内联脚本与内联事件处理器。
- **API 与前端契约**：前端调用的 dashboard/roots/scan/apply/files(search/select/reset/ignore/apply)/import/url/works/jobs(cancel)/image/poster 路径在后端均有对应路由；响应字段与 `docs/API.md` 一致（`apply` 增补 `warnings`、`import/url` 带 `fileId` 时增补 `file`，向后兼容）。
- **Windows 特殊文件名端到端**（`QA-PASS`）：含中文、日文、空格、括号、全角 `＆`、`%`、`#` 的文件名可完成扫描→选择→写 NFO/海报→`/api/poster/:id` 读取→重新应用时旧 NFO 进入备份目录且被新内容替换；输出名规则 `<base>.nfo`、`<base>-poster.jpg` 正确。
- **NFO XML 转义**（`QA-PASS` + `src/export.js:16-24`）：`& < > " '` 全部转义，XML 1.0 非法控制字符被剔除，`uniqueid`/`website`/演员/标签均正确转义，无标签注入。
- **文件状态机基础路径**：`applied` 前必须 `ready` 且有 `matched_work_id`；重置保留已写输出记录（与文档一致）；批量应用对不存在/非 ready 的 ID 计入 `failed`；根目录删除通过外键级联清理索引且不触碰媒体文件；扫描取消时不执行失效清理（`src/scan.js:161`）。
- **评分**：编号一致 + 标题一致 ≥0.9；编号不同或低于阈值不会自动选中；无编号最高 0.86 < 0.9，不会自动确认；不同编号且标题无关的候选被压制。未发现可导致错误自动选中的评分路径。
- **写接口防护**：回环 Host、同源 Origin/Referer、`Sec-Fetch-Site`、JSON Content-Type 校验已覆盖 POST/PUT/PATCH/DELETE（BUG-05 回归通过）。
- **搜索接口状态守卫**（`QA-REG（原 BUG-09…）`）：`searchFile` 对 `ready/applied/ignored` 直接返回当前详情，不发起来源请求、不改写状态/作品/输出；`unmatched/candidates/error` 仍正常搜索（BUG-09 回归通过）。

## 5. 测试运行记录

```powershell
# 全量（默认，全部常驻执行，无跳过）
cd gvscraper
node --test --test-isolation=none tests/*.test.js
# → tests 48 / pass 48 / fail 0 / skipped 0 / exit 0

# 只跑 QA 测试（QA_SHOW_BUGS 已无跳过副作用，结果同为全绿）
$env:QA_SHOW_BUGS='1'
node --test --test-isolation=none tests/qa_audit.test.js
# → tests 13 / pass 13 / fail 0 / skipped 0 / exit 0
Remove-Item Env:QA_SHOW_BUGS
```

- QA 新增测试文件：`tests/qa_audit.test.js`（4 个 QA-PASS 契约/安全项 + 9 个 QA-REG 已修复回归项：原 BUG-01~09，全部常驻执行）。
- 环境：Windows，Node.js v26.13.0，仅回环/临时目录，无外网、无浏览器、无真实用户数据。
- 未覆盖项：真实浏览器交互与可访问性（未启动浏览器）；真实外网 provider 可用性（离线 fixture 为准）；任务取消/队列的并发时序压测（仅代码审查：任务队列串行、协作式取消、排空时置 cancelled，未发现确定性缺陷）；`web/app.js` 未逐行审完，重点抽查了转义、图片 URL、设置保存、抽屉搜索/应用/重置/导入与批量流程。
