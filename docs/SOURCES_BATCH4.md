# 后续来源补充

## KO TUBE（`kotube`，official，默认启用）

- 首页：`https://www.ko-tube.com/` 为年龄确认页；公开入口是 `/top`。
- 搜索：先 GET `/top` 获取 `KO_TUBE_PC` cookie；再 GET `/search/index?kw=<关键词>&sk=0`，跟随 302 到 `/search/result/keep:1`，全程保存 cookie。站内仅支持标题关键词搜索，不支持按品番检索（`KG532`、`KT-95964` 实测 0 件）。
- 详情：`/product/index/<id>`（单品）、`/package/index/<id>`（套餐）、`/extra/package/<id>`（特典，当前不解析）。
- 编号：`KT-<单品ID>` 可由单品 URL 直接取得；套餐品番（`KG532` 等）需从页面的 KO VIDEO DVD 链接提取，或在标题搜索后缓存映射，不能冷启动按品番搜索。
- 可解析：标题、封面、剧照、演员、メーカー、レーベル、DVD 发售年月、时长、标签、简介；套餐页缺演员/标签/时长时保持空值。
- 推荐路由：仅 `KT`；不要复用 KO VIDEO 的 K* 前缀。
- 限制：每实例首次请求取一次 `/top` cookie；只解析搜索结果第一页 60 条，`/extra/package` 不解析；不抓取登录后的样例视频。

## STR8 BOYS（由 HUNK CHANNEL 代销，无独立 provider）

- 独立官网 `str8boys.com` 当前不可达；HUNK CHANNEL 公开代销 STR8 BOYS 的 `SB` 系列（实测 100 个结果覆盖 SB-A/C/I/K/M/N/O/T 等前缀）。
- HUNK CHANNEL 路由新增前缀 `SB`，标题关键词新增 `STR8 BOYS` / `STR8BOYS` / `ストレートボーイズ` / `STR8`。
- 搜索前将文件名常见写法归一为 HUNK 站点写法：`SBM-0578` / `SBM0578` → `SB-M0578`，`SBK-0204` → `SB-K0204`，带字母后缀（如 `SB-M0528D`）保持后缀。
- 通过 HUNK 详情可取得标题、厂牌（studio = STR8 BOYS）、封面、发行日与时长；HUNK 公开页不提供演员/导演/评分，保持空值。
- 实测 `SBM-0578`、`SBM-0528D`、`SBK-0204` 均可搜索并取得封面。
