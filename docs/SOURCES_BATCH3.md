# 第三批来源（官方配信 / 分销商）

本批新增 3 个来源，后续再补充 KO TUBE 后共 18 个来源（见 `SOURCES_BATCH4.md`）；其中 `japan_pictures` 与 `surugaya` 默认关闭。

## Men's Rush.TV（`mensrush`，official，默认启用）

- 首页：`https://www.mensrush.tv/`，入口 18 岁确认页；公开接口直接访问 `top.php`。
- 搜索：`GET /list.php?keyword=<关键词>`（`&page=` 从 0 开始，每页 42 项）。
- 详情：`GET /single.php?id=<编号>_DL`（如 `GT-2863_DL`、`MR-KR2430_DL`）。
- 可解析：编号（URL id 去掉 `_DL`）、标题、厂牌（メーカー）、演员、标签、时长、简介、封面、样例图。
- 不公开：发行日、系列、导演、评分；`label` 为空。
- 路由前缀：`MR`（メンズラッシュ）、`GT` / `TOU`（GET-film 系）、`RSA`（JOCK VIDEO 等 Men's Rush 代销系列）、`CAPY`（Capybara 系列；HUNK 无结果时由 Men's Rush 补全）、`BOB`（Men's Rush 配信的 BOB 系列）。
- 标题关键词：`メンズラッシュ`、`Men's Rush`、`Men's Rush.TV`、`mensrush`、`GET-film`、`ゲットフィルム`。
- 站点还代销 JUS / CAPY / GONA / HAR / FANS 等厂牌，但这些已有各自官网，默认不纳入路由，避免重复请求。
- 详情长标题可能被截断；`search` 会用列表页完整标题补全，并标记 `raw.titleRecoveredFromList`。
- 实测：`GT-2863`、`TOU-120` 可自动选中 Men's Rush.TV 并取得封面。

## 駿河屋 Surugaya（`surugaya`，distributor，默认关闭）

- 首页：`https://www.suruga-ya.jp/`；搜索 `/search?category=&search_word=<关键词>&searchbox=1`；详情 `/product/detail/<商品ID>`。
- 年龄确认：使用站点公开 Cookie `safe_search_option=3; safe_search_expired=3`；不处理登录/验证码。
- 可解析：标题、メーカー、型番、管理番号、发售日、定価、售价、状态、分类、主封面、JAN（仅详情表中存在时）。
- 缺失：演员、导演、系列、评分、多样例图；JAN 通常只在買取页。
- 当前本机访问全部路径被 Cloudflare Managed Challenge 返回 403，`web_fetch` 同样被拦截；按约束不绕过人机校验，因此适配器默认关闭。fixtures 基于公开索引真实商品字段与公开 scraper 选择器重建，已注明不是原始页面快照。
- 可路由前缀：`KPAN`、`KBEA`、`KPP`、`HNK`、`WIG`、`COAVBSD`、`WEBSDV`、`CODTDV`（与官方来源重叠，用于补全；启用后需注意请求量）。
- 标题关键词：`ゲイDVD`、`駿河屋`、`Surugaya`。
- 图片 CDN `cdn.suruga-ya.jp` 通过 provider 的 `imageHosts` 加入图片代理白名单，但不加入页面 URL 导入主机列表。
- 若当前网络可正常通过 Cloudflare，可在设置中手动启用。

## まんだらけ Mandarake（`mandarake`，distributor，默认启用）

- 入口：`order.mandarake.co.jp` 需要先 GET `https://www.mandarake.co.jp/index2.html` 取得公开 `tr_mndrk_user` cookie。
- 搜索：`GET /order/listPage/list?keyword=<关键词>`（只取第一页 48 件）。
- 详情：`GET /order/detailPage/item/<商品ID>`。
- 成人区公开可抓，`ゲイDVD` 实测 132 件，无需登录。
- 可解析：标题、价格、发货店铺、商品状态、分类标签、R18+ 标记、封面/样例图；商品页无番号/メーカー/型番/发售日/演员/时长。
- `code` 恒为空，**不参与按番号路由**，最高只能靠标题匹配（无番号候选不自动选中）。
- 标题关键词：`ゲイDVD`、`まんだらけ`、`Mandarake`；手动输入非番号关键词时会查询全部启用来源，包括 Mandarake。
- 默认启用，适合补充二手在售/售罄、店铺、价格与封面；不用于确认作品番号。
