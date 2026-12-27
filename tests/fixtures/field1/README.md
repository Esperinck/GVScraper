# FIELD EXPRESS fixtures（2026-12 公开页面）

所有 fixture 取自 `https://field1.co.jp/` 的真实公开页面（Python 网络桥抓取），只裁掉样式、脚本、
导航与侧栏，保留解析器实际依赖的原始标记。测试完全离线，不访问外网。

| 文件 | 来源 | 说明 |
|---|---|---|
| `search_athelete.html` | `https://field1.co.jp/?s=ATHELETE` | 真实搜索结果页，保留 `<div class="search-li type-grid">` 内 10 张 `<article>` 卡片（DVD + VOD），裁掉其余页面。 |
| `search_empty.html` | `https://field1.co.jp/?s=zzzznonexistentzzzz` | 真实无结果页，仅保留 page-header 与「該当する項目は見つかりませんでした。」；没有 `.search-li` 容器。 |
| `detail_ath08d.html` | `https://field1.co.jp/item/itemgenre/sell-dvd/dvd-ath/ath08d/` | 真实 DVD 详情 `<article>`：标题、简介、封面、`.itemsubimg` 样例图、价格/在庫。 |
| `detail_vod.html` | `https://field1.co.jp/item/itemgenre/sell-movie/mv-ath/ath08mv_07/` | 真实 VOD 详情 `<article>`：`vod-spec-table`（発売日/再生時間/仕様/解像度/ファイル容量）与「準備中」状态。 |
| `detail_deb03d.html` | `https://field1.co.jp/item/itemgenre/sell-dvd/dvd-deb/deb03d/` | 真实 DEBUT 详情 `<article>`，h1 标题含实体 `&#038;`。 |
| `age_gate.html` | `https://field1.co.jp/` | 真实年龄确认页，保留 EXIT / ENTER 按钮组（`?entered=true`）。 |
| `detail_relative.html` | 由 `detail_ath08d.html` 派生 | 仅把 `https://field1.co.jp/active2/...` 图片地址改为 `../../../../../active2/...` 相对路径，用来验证相对 URL 解析；其余结构不变。 |
| `detail_sjis.html` | 真实文本片段 + 真实详情结构，CP932 编码 | 站点当前是 UTF-8；该文件用真实标题「アスリート８」与真实简介开头片段生成 Shift_JIS/CP932 字节，验证按响应头/meta charset 解码。 |

缺字段说明：公开详情页没有演员、标签（ジャンル）、导演字段；系列由分类路径（dvd-ath / mv-ath 等）映射而来。
VOD 规格表只有年份（如「2005年」），适配器不拼造完整日期，`releaseDate` 保持 `null`，年份写入
`raw.releaseYear` / `raw.releaseDateText`。
