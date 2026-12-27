# Mandarake fixtures（真实探测记录）

探测时间：2026-12-27（Asia/Shanghai），来源 `https://order.mandarake.co.jp/order/`。
所有 HTML 均为站点原始响应（UTF-8），未改写结构；仅作为离线测试 fixture。

## 会话

- 直接 GET `order.mandarake.co.jp/order/...` 会 `302 Location: https://www.mandarake.co.jp/`。
- 先 GET `https://www.mandarake.co.jp/index2.html` 会下发
  `Set-Cookie: tr_mndrk_user=...; path=/; domain=.mandarake.co.jp`；带上该 cookie 后
  order 子域返回 200（实测只带这一个 cookie 即可）。不需要登录。

## 文件与来源 URL

| fixture | 来源 URL |
| --- | --- |
| `list_geidvd.html` | `https://order.mandarake.co.jp/order/listPage/list?keyword=%E3%82%B2%E3%82%A4DVD` |
| `list_empty.html` | `https://order.mandarake.co.jp/order/listPage/list?keyword=KPP-1132` |
| `list_hunk.html` | `https://order.mandarake.co.jp/order/listPage/list?keyword=HUNK` |
| `detail_1358754591.html` | `https://order.mandarake.co.jp/order/detailPage/item?itemCode=1358754591`（スーパースリー アダルトDVD ゲイ …） |
| `detail_1355092049.html` | `https://order.mandarake.co.jp/order/detailPage/item?itemCode=1355092049`（ACCEED アダルトDVD IKUZE20 EMPEROR） |
| `detail_1301768038.html` | `https://order.mandarake.co.jp/order/detailPage/item?itemCode=1301768038`（NECA PLAYER SELECT HUNK 7インチ，非成人） |
| `detail_1358755514.html` | `https://order.mandarake.co.jp/order/detailPage/item?itemCode=1358755514`（售罄；h1 内带 `new_arrival` 角标） |
| `detail_missing.html` | `https://order.mandarake.co.jp/order/detailPage/item?itemCode=9999999999`（HTTP 404 的 18 字节响应） |
| `adultConfirm.js` | `https://order.mandarake.co.jp/content/lib/adultConfirm.js`（年龄确认脚本，仅浏览器端行为） |

## 实测结果

- `keyword=ゲイDVD`：`検索結果 132`，第一页 48 件全部带 `class="block adultItem" data-adult="1"`；
  含 COAT / KO COMPANY / ACCEED / 海鳴館 / Freedom Video 等厂牌的ゲイDVD/ゲイDVD-R。
- `keyword=KPP-1132`、`KPAN030`、`HUNK-190`（以及全角/空格变体）均 `検索結果 0`；
  `keyword=KPP` 命中的是无关商品。站点搜索只匹配商品标题，不匹配番号/型番。
- `keyword=HUNK`：12 件（手办/玩具/书籍为主，混有 2 件 adult 的 CD/同人），说明结果并不限于 GV。
- 列表卡片字段：`data-adult`、`data-itemidx`（itemCode）、店铺、商品番号、标题、图片、价格
  （`600円 (税込 660円)`）、`売り切れ`。
- 详情页字段：`h1` 标题、`meta itemprop="price"`（税抜，如 1,000）、`__shop`（発送店舗）、
  `__itemno`（店铺库存号，非作品番号）、`__stock_state`、`商品状態`、`カテゴリ`（店名/アダルト/アダルトDVD）、
  `大きさ`、主图与 `elevatezoom-gallery` 样例图、`商品情報` 的标签（`serchKeyWord` 链接）与 `R18+`。
  没有 メーカー・型番・発売日・出演者・収録時間。

## 年龄确认

成人商品在服务端 HTML 中即完整返回（标题、图片、价格）。`adultConfirm.js` 只在浏览器端把
`.adultItem` 的链接改写为 `#adult_confirm` 并展示确认框，点击“18歳以上です”后写
`adult_confirm=1` 并重新跳转；不设置该 cookie 也能读取到同样的服务端内容。
适配器不设置 `adult_confirm`，不处理登录/验证码，只解析公开 HTML。
