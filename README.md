# GVScraper

本地优先的日本成人 GV（Gay Video）元数据刮削器。提供中文图形界面：扫描硬盘或 NAS 上的影片文件，解析编号与标题，从公开页面检索作品信息，人工确认候选后写入 Kodi / Emby / Jellyfin 可读的 NFO、海报与剧照。

> 仅面向 18 岁以上用户。软件只处理公开作品元数据与封面图片，不下载影片、不移动或删除媒体文件。

## 功能

- **GUI 工作台**：深色资料库风格本地 Web 界面，首次启动自动打开浏览器。
- **程序图标**：使用用户提供的图片居中裁剪为圆角正方形（`assets/gvscraper.svg` / `.ico` / `.png`），用于侧栏品牌、系统托盘、浏览器 favicon 与 apple-touch-icon。
- **顶部任务状态**：批量抓取任务信息移至顶栏「本地服务」状态左侧；点击任务胶囊可展开/收起进度详情、当前文件、成功/失败/跳过统计、取消与查看文件库。
- **作品库 / 文件库分页**：两处都支持每页 `10 / 30 / 50 / 100 / 200`；作品库默认 30 部、文件库默认 50 个，切换后回到第 1 页。选择结果写入浏览器本地存储，刷新或下次打开会保持上次选择，不需要重复设置。
- **文件库封面筛选**：工具栏新增封面筛选，可选「全部封面 / 有封面 / 无封面」；无封面指既没有本地海报，也没有已选作品的封面 URL，可与状态、关键词和媒体目录筛选组合。
- **系统目录选择**：添加媒体目录、设置移动目标目录时点「选择目录…」会弹出操作系统原生目录选择窗口（Windows 文件夹选择框），不再在网页内内置目录列表；选中后路径填回输入框，仍可手动修改或直接输入任意路径。
- **媒体目录**：添加多个本地/NAS 目录，递归扫描常见视频格式（mp4/mkv/avi/wmv/mov/m4v/ts/flv/rmvb/webm 等）。
- **文件名解析与番号别名**：识别 `[KG532]`、`KRA081_DVD`、`HUNK-0123`、`CO-ME00038`、`PDR-019`、`KPAN121B_DVD`、`ERS-139` 等写法；自动归一全半角、连字符/下划线、补零与销售后缀，并处理 KO 番号别名：
  - `PDR19` ↔ `KPAN019`、`PDR-028` ↔ `KPAN028`（PANDORA 新旧番号）；
  - `BEA398` ↔ `KBEA398`、`ERO259` ↔ `KERO259`、`BUM065` ↔ `KBUM065`、`SF246` ↔ `KSF246`、`KRA`/`RA`、`KGS`/`GS` 等 K 前缀写法；
  - `BYB-0072` ↔ `BOYS.BANK-72`（BOYS.BANK 旧缩写；BOY STUDIO 同作品）、`SBM-0688` ↔ `SB-M0688`（STR8 BOYS/HUNK 写法）、`BOB` 走 Men's Rush 官方配信；
  - `XIK-11002` ↔ `GV-XIK11002`、`FRZ-0504` ↔ `GV-FRZ0504`、`COB-002` ↔ `GV-COB002`（G@MES 系列省略 `GV-` 的旧文件名写法；`COB` 与 `COBL` 不合并）；
  - `OAV1025` ↔ `GV-OAV1025`（G@MES 的 OAV 系列省略 `GV-` 的旧文件名写法）；
  - `ERS139` ↔ `KERO140` 这类数字不连续的旧新番号，使用 GV WiKi 详情页 `raw.codes` 中同时列出的官方编号做精确匹配，不按数字猜测；
  - `SUI002` 与 `KSUI002`、`KUR` 与 `KKUR` 等可能同时存在的不同商品线不会被误合并；检索时会尝试合理的别名关键词，但评分只认编号键或来源元数据明确列出的旧新番号。
  - 文件名只有番号、没有标题时，编号命中（含上述归一后的别名）也足以自动选中候选；标题仍用于同番号候选间的排序。
- **多来源检索（22 个来源，20 个默认启用）**：
  - 第一批厂商官网：[HUNK CHANNEL](https://www.hunk-ch.com/)（G@MES / HUNK 官方配信，同时代销 Capybara Works / カピバラワークス 的 KPP 系列与 STR8 BOYS 的 SB 系列）、[GAMES VIDEO](https://www.games-video.co.jp/)（G@MES 官方通贩）、[ACCEED](https://acceed.jp/)、[COAT 官方（CLUB CK）](http://www.coat.co.jp/)。
  - 第二批厂商官网：[FIELD EXPRESS](https://field1.co.jp/)、[BRAVO WORKS](https://www.bravo-japan.com/)、[EXFEED](https://exfeed.jp/)、[NS-CH（西麻布撮影所）](https://ns-ch.com/)、[JUSTICE / GUILTY](https://www.justice01.com/)、[海鳴館](https://www.kaimeikan.co.jp/)；[JAPAN PICTURES](http://www.japan-pic.com/) 已保留适配器但默认关闭（商店 HTTPS 证书过期，当前匿名不可达）。
  - 第三批 / 分销来源：[Men's Rush.TV](https://www.mensrush.tv/)（官方配信站，同时代销 GET-film 等）、[駿河屋 Surugaya](https://www.suruga-ya.jp/)（当前 Cloudflare 403，适配器默认关闭）、[まんだらけ Mandarake](https://order.mandarake.co.jp/order/)（公开二手成人目录，仅按标题关键词检索）、[ONA COLLE](https://ona-colle.net/)（官方配信站，自动处理年龄确认 Cookie，标题搜索 + `/video/<id>` URL 导入）。
  - 既有来源：[GV WiKi](https://www.gvwiki.com/)（公共作品 wiki）、[KO VIDEO](https://ko-video.com/)（KO 各子厂牌官方 DVD 目录）、[KO TUBE](https://www.ko-tube.com/)（KO 官方配信站，标题搜索 + URL 导入）。
  - 公共资料库：[GVDB](https://md.gvdb.org/)（按演员卡聚合公开出演番号、标题、发行年月、厂牌标签，用于演员别名与作品交叉补全）。
- **按番号路由**：文件有番号时只请求前缀匹配的官网 + 通用来源（GV WiKi / GVDB），不会把每个文件广播到全部来源；手动输入标题/演员名时查询全部已启用来源。来源开关可在设置中逐一控制；当前来源统一归入「日本厂商」分组，分组总开关独立于各来源开关，关闭总开关不会改写各来源自己的启用状态。
- **来源容错**：任一来源 403/429/人机校验只影响自身；进入短暂熔断后该来源会被跳过，其他来源继续检索。GVDB 返回 200 的 Imunify360 等待页也会被识别为限流错误，不再伪装成“无结果”。旧索引在搜索时会按最新规则重新解析文件名，无需整库重扫。
- **检索加速（保守方案）**：跨搜索共享来源搜索/详情缓存（TTL 10 分钟、每个来源最多 500 条），上下部与重复文件可复用；每个来源最多请求 6 条候选（原 8 条），GV WiKi 先按卡片标题/番号排序后再抓详情、详情预抓下限从 8 降到 4；官方来源优先尝试现行 K 前缀再尝试旧前缀。GV WiKi 搜索另有独立的最小间隔（默认 8000ms，可设置 3000–30000ms）并跨搜索排队，检测到「検索回数/上限に達」等限流文字会明确报错并熔断，避免达到每分钟上限后直接跳过来源。不提高请求频率、不做并发抓取、不改网络桥。
- **扩展番号解析**：JUSTICE/GUILTY 的 `JUSTICE18(5th) ↔ JUSTICE5TH18`、`GUILTY06(4th) ↔ GUILTY4TH06` 自动归一并在评分时作为同一编号处理。CAPY / カピバラワークス 的 `KPP` 与 `CAPY` 是同一作品的两套番号，但数字并不总是相同（如 `KPP-1006 ↔ CAPY-1005`），因此不按同号硬合并；只采用 GVDB / GV WiKi `raw.codes` 中明确记录的交叉番号，搜索时会用发现的交叉番号二次查询官方来源。`KPP` 系列按 4 位补零：`KPP-344 ↔ KPP-0344`。
- **番号写法统一**：G@MES 的 `GV-` 系列集中登记在 `GV_SERIES_PREFIXES`，新增系列会自动获得带 `GV-` / 省略 `GV-` 两种匹配和路由；连字符兜底只在来源声明 `hyphenFallback` 且常规写法全部失败后追加，避免正常来源产生多余请求。
- **文件名整理标签**：`【Mix】`、`【优秀】`、`【精选】`、`【1080p】` 等方括号内的发布/质量标签不会作为标题或演员参与匹配，也不会因为误判标题导致纯番号文件被低分过滤；有真实标题时仍正常保留标题。
- **码率/画质标签**：文件名中的 `1500K`、`2000K`、`1500kbps` 等码率标记不再被当作标题参与评分，避免 `【Mix】Kbea312 1500K.mp4` 这类文件明明有数据却被过滤成 0 个候选。
- **FC2 番号**：支持 `FC-1901404` 这类 7 位 FC2 PPV 编号解析，并通过 GVDB 的交叉番号（如 `FC-1901404 ↔ SBM-0030`、`FC-3088011 ↔ OC-158`）二次查询正式来源；GVDB 未收录的纯 FC 作品仍需要专用 FC2 来源，GVDB 被验证拦截时会弹出人工验证提示。
- **番号统一展示**：`{code}` / `{codes}` 现在会把同一作品的全部已知番号合并展示，例如 `KPP-1006 + CAPY-1005`、`KPAN019 + PDR19`；不会根据前缀猜测并生成不存在的同号番号。`{newcode}` 仍只取现行单个新番号，`{sourcecode}` 仍是来源原番号。重命名和作品文件夹命名共用同一套合并结果，NFO 的 `<num>` 仍保留主番号。
- **多来源默认选择**：每个信息源先取最高分候选，再两两比较标题相似度（阈值 0.6）。标题相似时优先默认选取有封面的信息源；任一来源标题差异过大时不自动选中，文件停留在“待确认”，等待用户手动选择。单一来源仍按自动选中阈值处理。
- **来源人机验证提示**：GVDB、GV WiKi、Surugaya 等来源返回人机验证/Cloudflare/HTTP 403/429/503 时，本次搜索其他来源继续完成；页面弹出“来源需要人工验证”提示，列出被拦截来源、原因与来源地址。批量抓取任务也会累计验证来源并提示。
- **候选评分（标题优先）**：文件有实质标题时，标题是主信号（权重 0.85；同时有番号时标题 0.80、番号仅 0.15），编号相同但标题明显冲突的候选会被降权/排除；只有纯番号、没有标题的文件才沿用编号 0.90 主权重自动确认。标题相似度支持平假名/片假名归一、NFKC、去标点；演员线索作为辅助。高置信自动选中，其余进入人工确认。每个来源串行限速，默认请求间隔 900ms，可在设置调整。
- **跨来源元数据补全**：选用或自动选中某来源候选时，按番号键（含别名/补零/raw.codes）找到同作品的其他来源候选，只补齐主候选缺失的字段，不覆盖官方已有的标题/发行日/封面等。实测 HNK-190 以 GAMES VIDEO 为主，自动从 GVDB 补 6 位演员、从 GV WiKi 补系列/评分；PDR/KPAN、ERS/KERO 等别名也能跨来源合并。
- **标签本地汉化**：候选列表、作品库、文件摘要与写入 NFO 的 `<genre>` 标签统一按内置本地词典 `src/tag-glossary.js` 转为简体中文（如 `スリム・細め → 苗条・偏瘦`、`中出し → 内射`、`筋肉・ガチムチ → 肌肉・壮硕`）。完全离线、不联网；品牌/英文/未知标签保留原文，数据库仍保留来源原文，可在设置中关闭或随时切换。支持后缀规则（`〜フェチ → 〜恋物癖`、`〜好き → 喜欢〜`）与复合标签。
- **人工确认 / 手动兜底**：候选对比、一键选用、手动输入关键词、粘贴任一已支持来源的详情页/搜索页 URL 导入、忽略/重置。
- **文件详情快捷打开**：文件详情抽屉提供「打开影片」和「打开所在文件夹」两个按钮；分别用系统默认播放器打开影片，或在资源管理器中打开影片所在目录。只使用数据库记录的本机路径，文件/目录不存在时给出错误提示。
- **批量任务**：后台扫描、批量抓取候选、批量应用；支持进度、错误列表与取消。批量抓取候选已改为服务端后台任务（`search`），网页刷新、关闭后重新打开都不会中断当前任务，页面会从 `/api/jobs` 恢复进度。批量应用前可在弹窗选择最低置信度比例（0–100%），低于阈值的已选文件记为“跳过”而不是失败，保持原状态且不写入 NFO/图片、不移动文件；API 对应 `minConfidence`（0–1）。
- **全部应用**：文件库页首按钮会汇总文件库中全部 `ready` / `applied` 文件（不受当前分页、状态筛选和搜索影响），打开与批量应用相同的置信度确认弹窗后启动后台 `apply` 任务；无需逐页勾选。已完成的文件会按当前重命名/移动/独立文件夹设置重新应用并保留备份。
- **批量重置**：在文件库勾选多个文件后使用批处理栏的「批量重置」；会先弹出二次确认，再清空所选文件的候选列表、已选作品和匹配状态，回到「待匹配」。已写入的 NFO/封面/剧照不会删除；完成后记录一次批量 `reset` 操作。
- **图片加载优化**：图片代理使用独立的 4 并发队列，并绕过 `PoliteHttp` 的按主机串行限速，避免同一 CDN 的封面逐个等待；失败图片缓存 30 秒负结果，避免浏览器反复请求坏图。
- **首屏与列表加载**：仪表盘优先加载概览、目录和健康状态，最近操作与后台任务后置加载；文件库/作品库在筛选、翻页、搜索时取消过期的旧请求，避免慢请求回写覆盖新结果。
- **清理无主 NFO / 封面 / 空目录**：文件库页首「清理无主文件/空目录」按钮会扫描所有已添加媒体目录，删除没有同目录对应视频、且未被文件库记录引用的 `.nfo`、`-poster.*`、`-fanart.*` 残留文件；随后递归删除媒体目录中的空文件夹，但不会删除已添加的媒体根目录。不会删除视频文件，仍被数据库引用的输出会保留。以后台 `cleanup` 任务执行，支持进度、取消与最近操作记录。
- **导出**：默认同目录旁路写入 `<文件名>.nfo`、`<文件名>-poster.<ext>`、可选 `<文件名>-fanart.<ext>`。重新应用会先把旧输出备份到 `data/backups/`。
- **重命名影片**：设置页可启用重命名模板，支持普通文字/标点等自定义字符与 `{code}` / `{codes}`（全部已知番号，如 `KPP-1006 + CAPY-1005`）、`{newcode}`（只取现行单个新番号，如 `PDR19 + KPAN019 → KPAN019`）、`{sourcecode}`、`{title}`、`{originalTitle}`、`{actors}`、`{actor}`、`{studio}`、`{label}`、`{series}`、`{date}`、`{year}`、`{runtime}`、`{rating}`；另有分部变量 `{part}`、`{partLabel}`、`{partTotal}`、`{partOf}`、`{partSuffix}`。原扩展名自动保留，Windows 非法字符自动替换。「重命名最大字符数」可设 20–200（默认 150，不含扩展名），超出自动截断、扩展名保留。
- **重命名/文件夹标题清理**：设置页新增“重命名/文件夹标题去除宣传与画质标签”开关，默认开启。`【カピバラワークス：Full HD】`、`【HUNKオリジナル：Full HD】`、`【配信限定】`、`【高画質】` 等方括号宣传/画质标签不会进入 `{title}`；`{originalTitle}`、候选展示与 NFO 标题仍保留原始元数据。可随时关闭开关保留原文。
- **SMB/NAS 文件名保护**：文件名主体除字符上限外还限制为约 240 个 UTF-8 字节，写入时的临时文件使用短随机名，避免网络盘 255 字节文件名限制导致 `ENOENT`/`ENAMETOOLONG`；目标最终文件名、NFO、海报、剧照仍按正常名称落盘。
- **移动文件**：设置页可启用“移动影片到目标目录”，应用时把影片与 NFO/封面/剧照一起移动到指定目录；目标目录不存在时自动创建并加入媒体目录索引。
- **目录归纳（两级）**：可分别启用“为每部作品建立独立文件夹”和“分组文件夹”，两者互不依赖。独立作品文件夹按 `{code} {title}` 等模板建立；`{code}` 与重命名共用同一套全部已知番号，如 `KPP-1006 + CAPY-1005 作品`。分组文件夹可按 **厂牌**（label，缺失时回退 studio）、**制作商**（studio）或 **番号系列**（新番号前缀，如 `KPAN019 → KPAN`、`BR-099 → BR`、`JUSTICE5TH18 → JUSTICE`）建立；只开分组时结构为 `D:\GV\PANDORA\影片.mp4`，同时开独立作品文件夹时为 `D:\GV\PANDORA\KPAN030 作品\影片.mp4`。启用移动时基准目录为目标目录，否则为当前影片目录。影片本体、NFO、封面、剧照跟随进入对应目录；上下部默认放同一作品文件夹，若模板含 `{partLabel}` 也可每部单独成夹。已在该分组/文件夹内时重新应用保持幂等。
- **厂牌分组别名归一**：厂牌/制作商名称会先归一后再建分组目录，避免同一厂牌生成多个文件夹。例如 `Capy カピバラワークス`、`Capybara カピバラワークス`、`カピバラワークス` 统一为 `Capybara カピバラワークス`；`KO`、`KO-VIDEO`、`KO VIDEO`、`KO COMPANY`、`KO TUBE` 统一为 `KO VIDEO`；`BRAVO!`、`BRAVO WORKS`、`BRAVO-WORKS` 统一为 `BRAVO!`；`Men's Rush.tv` 与 `Men’s Rush.tv` 及 `メンズラッシュ` 统一为 `Men's Rush.tv`。未登记名称会消除大小写/全半角/空格差异；`KO EAST`、`BEAST`、`PANDORA` 等独立标签不合并。已有文件夹需重新应用才会迁移到归一后的目录，可用文件库「全部应用」批量处理。
- **多部影片适配**：识别 `1of2 / 2of2`、`前編 / 後編 / 中編`、`上巻 / 下巻`、`Part 1 of 3`、`Vol.2`、`第1部`、`第一話`、`EP03`、`Disc 1`、`其の二` 等分部标记；标题匹配时剥离分部标记，避免上下部找不到作品或互相比对失败。重命名模板未写分部变量时自动追加 `- 第1部`（默认模板为 `{code} - {title}{partSuffix}`），上下部文件名、NFO、海报不会互相覆盖；文件列表显示分部徽标。`前後編` 视为完整版，不误判为後編。
- **封面占位图过滤**：识别 GV WiKi 的 `no-image.webp` 及 `noimage / placeholder / dummy / nowprinting / blank / loading` 等来源默认图，绝不保存为 coverUrl 或下载成海报。GV WiKi 缺封面时返回空封面，并从同作品的官网候选（如 KO VIDEO）自动补齐；已有数据库中的占位封面在读取/应用时也会被忽略。
- **番号纠错二次刮削**：GVDB / GV WiKi 找到正确番号但当前候选都没有可用封面时，只在「文件名番号错误/缺失」或「厂商页面首轮搜索无结果」的情况下，用发现的番号重新搜索匹配前缀的官方厂商来源；文件名番号正确且厂商已有结果时不会重复请求。二次结果会正常参与评分、自动选中与封面补全。
- **缺失封面补全（可选）**：作品库工具栏的「补全缺失封面」会扫描已应用影片，找出作品没有封面 URL 或本地 poster 丢失的记录；按同作品番号/标题重新路由搜索候选，只补齐缺失的封面/剧照字段，再按当前路径下载 poster 并补写 NFO。不会重命名、移动或改动番号/标题/来源；搜索不到计入跳过。后台任务类型为 `cover`，进度在顶栏显示，可通过 `POST /api/covers/retry` 触发。
- **作品库**：查看已选作品、演员、标签、关联文件与本地海报。
- **零 npm 依赖**：仅需 Node.js >= 22.5（使用内置 `node:sqlite` 与 `fetch`），无需 `npm install`，无外网 CDN/字体。
- **系统代理友好**：检测到本机 Python 3 时自动启用标准库 HTTP 桥（不安装任何 pip 包），由它处理 Windows 系统代理与 Cloudflare 访问；网络桥使用长驻 Python worker + 线程池，避免每次请求启动进程并阻塞 Node 事件循环；未检测到 Python 时退回 Node 原生 `fetch`。

## 快速开始

1. 确认已安装 Node.js 22.5 或更高版本：

   ```powershell
   node --version
   ```

   推荐同时安装 Python 3.8+（仅作为可选的网络传输桥，程序会自动探测 `%LOCALAPPDATA%\Python\bin\python.exe` 与 PATH 中的 `python`/`python3`/`py`；也可用环境变量 `GVSCRAPER_PYTHON` 指定解释器）。在需要走系统代理的网络环境中，没有 Python 时 Node 原生 fetch 可能无法访问来源站；启动横幅会显示当前使用的网络通道。

2. 双击项目根目录的 `启动 GVScraper.bat`。Windows 下会通过 `scripts/gvscraper-tray.vbs` + `gvscraper-tray.ps1` 在后台启动服务，并在系统托盘（后台程序栏）显示 GVScraper 图标；启动窗口会自动关闭，默认不带任务栏窗口。双击托盘图标可重新打开界面，右键菜单可打开数据目录、快速重启后台服务或退出并停止后台服务。再次双击 .bat 只会打开已有实例。

   仍可用命令行前台运行（显示日志、Ctrl+C 退出）：

   ```powershell
   cd gvscraper
   node src\server.js
   ```

3. 浏览器会自动打开 `http://127.0.0.1:8765`（端口被占用时会自动尝试后续端口；托盘模式会自动打开实际地址，前台模式以终端打印地址为准）。

4. 在「概览」添加媒体目录 →「扫描」→ 进入「文件库」：
   - 点文件行「搜索候选」；或选中多个文件后「批量搜索候选」。
   - 自动选中的文件状态为「可应用」；否则点开详情，在候选中「选用」。
   - 在详情抽屉检查 NFO 预览，点「应用」；或勾选多个可应用文件后「批量应用」。

5. 刮削完成后，同目录生成 NFO 与封面。将媒体库指向该目录，Kodi / Emby / Jellyfin 会读取本地 NFO 与图片。

## 数据存储与备份

默认数据目录 `gvscraper/data/`：

```text
data/
├─ gvscraper.db          SQLite：媒体索引、候选、作品、设置、操作日志
├─ backups/              每次覆盖 NFO/图片前的备份（时间戳 + 文件 ID）
└─ cache/images/         候选封面/剧照代理缓存
```

可通过环境变量 `GVSCRAPER_DATA_DIR` 或 `--data-dir <目录>` 修改数据目录。

## 命令行参数与环境变量

| 参数/变量 | 说明 | 默认 |
|---|---|---|
| `--port <n>` / `PORT` | 监听端口 | `8765` |
| `--host <addr>` / `HOST` | 监听地址 | `127.0.0.1` |
| `--data-dir <dir>` / `GVSCRAPER_DATA_DIR` | 数据目录 | `<项目>/data` |
| `--no-open` / `GVSCRAPER_NO_OPEN=1` | 不自动打开浏览器 | 自动打开 |
| `--quiet` | 不打印启动横幅 | 关闭 |
| `GVSCRAPER_PYTHON` | 指定作为网络桥的 Python 解释器路径 | 自动探测 |
| `GVSCRAPER_PYTHON_WORKERS` | Python 网络桥 worker 的并发线程数（1–16） | `8` |

## 测试

```powershell
cd gvscraper
npm test
# 等价于：
node --test --test-isolation=none tests/*.test.js
```

> 某些受限沙箱禁止 Node 测试运行器创建子进程，所以测试脚本显式使用 `--test-isolation=none`。

测试全部离线：

- `tests/core.test.js`：文件名解析、评分、NFO、扫描与导出备份。
- `tests/gvwiki.test.js`、`tests/kocompany.test.js`、`tests/hunk.test.js`、`tests/acceed.test.js`、`tests/gamesvideo.test.js`、`tests/coat.test.js`、`tests/gvdb.test.js`：第一批来源的真实 HTML fixture 解析。
- `tests/japanpictures.test.js`、`tests/field1.test.js`、`tests/bravo.test.js`、`tests/exfeed.test.js`、`tests/nsch.test.js`、`tests/justice.test.js`、`tests/kaimeikan.test.js`：第二批 7 个官网的离线 fixture 解析。
- `tests/routing.test.js`：按番号前缀/来源能力的路由回归（含旧番号别名与手动关键词全量搜索）。
- `tests/api.test.js`：HTTP API 全流程（目录 → 扫描 → 人工选择 → 应用 → 作品库 → 批量任务）。
- `tests/codes.test.js`：番号拆解、补零/别名查询变体、旧新番号匹配与仅番号文件的置信度回归。
- `tests/merge.test.js`：跨来源同作品判定与元数据补全（官方优先、缺口补齐、不覆盖已有字段、别名番号合并、API 写入/NFO 验证）。
- `tests/organize.test.js`：番号优先级、模板渲染/自定义字符、路径清理、移动/重命名/独立文件夹计划、冲突追加 `(2)`、目标根目录自动加入索引、重新应用幂等与 NFO 新番号。
- `tests/parts.test.js`：上下部/前后篇/多部/Part/Vol/第N部/EP/Disc 识别、标题剥离、标题归一、分部模板变量、自动后缀、上下部同一文件夹应用不冲突。
- `tests/images.test.js`：占位图 URL 识别、GV WiKi 无封面解析、同作品官方封面补全、旧库占位封面不下载为海报。
- `tests/folder-groups.test.js`：厂牌/制作商/番号系列分组名回退、两级目录计划、旧结构迁移、设置校验、应用移动与切换分组后重排。
- `tests/batch-confidence.test.js`：批量应用置信度筛选 API（低于阈值计入 skipped、保持 ready 状态、不写 NFO、无效阈值 400）。
- `tests/cover-retry.test.js`：已应用影片缺失封面补全（重新搜索同作品封面、下载 poster/补写 NFO、不移动文件、无来源时跳过）。
- `tests/system-picker.test.js`：系统目录选择器调用、取消、失败与单窗口锁。
- `tests/launcher.test.js`：托盘启动器使用的 server ready 文件（url/port/pid/dataDir）与健康检查。
- `tests/icon.test.js`：ICO 多尺寸、SVG、网页 favicon 链接与静态资源响应。
- `tests/open-file.test.js`：打开影片/所在文件夹的路径选择、Windows 环境变量传递、失败分支与 HTTP API。
- `tests/mensrush.test.js`、`tests/mandarake.test.js`、`tests/surugaya.test.js`：第三批来源的搜索/详情、字段缺失、缓存、分页/错误路径与限速串行。
- `tests/kotube.test.js`：KO TUBE 标题搜索 cookie/302 流程、单品与套餐详情、KT 品番直取、错误与限速。
- `tests/secondary-scrape.test.js`：GVDB/GV WiKi 番号纠错二次刮削（文件名番号错误/厂商无结果触发、厂商已有结果不重复、封面补全）。
- `tests/batch-search.test.js`：服务端批量抓取任务、取消、进度/结果持久化与 HTTP `/api/search`。
- `tests/cache.test.js`：TTL 缓存过期/容量淘汰、跨搜索共享缓存命名空间、官方来源查询前缀排序、单来源 6 条候选限制；GV WiKi 共享缓存测试见 `tests/gvwiki.test.js`。
- `tests/resilience.test.js`：旧标题/【Mix】前缀/一位数番号重新解析、BRAVO `BRV→BR` 旧番号、编号相同但标题冲突时降权、GVDB 200 人机校验识别、来源 403 熔断。
- `tests/localize.test.js`：本地标签词典、复合/后缀规则、品牌保留、去重顺序，以及服务层候选/作品/NFO 汉化、开关切换恢复原文且数据库保留原文。
- `tests/qa_audit.test.js`：独立 QA 回归（Windows 大小写重命名、改选海报隔离、写入失败回滚、状态守卫、同源 JSON 写保护、NFO 评分、候选序号校验等）。当前共 **414 项测试全部通过**。

## 来源说明与限制

- **GV WiKi**：仅按用户关键词按需查询与抓取详情，不做全站批量爬取；默认请求间隔 950ms。站点可能对部分国家/地区或网络环境不提供服务，此时请使用手动 URL 导入或其他来源。无封面时站点返回 `/static/app/img/no-image.webp`，适配器会跳过该占位图并返回空封面，由同作品官网候选补全；不会把默认图下载成海报。
- **KO VIDEO**：官方公开商品页，仅抓取在售/目录中公开可见的信息。
- **HUNK CHANNEL**：公开搜索 `/search.php?s=` 与详情 `/movie_detail.php?code=`；无登录/年龄 cookie 需求。公开详情页不含演员字段、导演、评分，不抓取或猜测。该站同时代销 Capybara Works（カピバラワークス）的 `KPP` 系列：`KPP-1132` 会路由到 HUNK CHANNEL + GV WiKi/GVDB，标题关键词 `カピバラワークス / Capybara / CAPY` 也能命中 HUNK。另代销 **STR8 BOYS** 的 `SB` 系列：`SBM-0578`、`SBM0578`、`SBK-0204` 等文件名写法会归一为站点使用的 `SB-M0578` / `SB-K0204` 再搜索；`STR8 BOYS / STR8BOYS / ストレートボーイズ / STR8` 标题关键词同样命中 HUNK，可取得封面、标题、厂牌、发行日与时长。STR8 BOYS 独立官网当前不可达，因此由 HUNK CHANNEL 代销适配。`OND21004` / `Ond21004` 这类省略 `GV-` 的旧文件名会按 `GV-OND21004` 路由和搜索，避免旧解析结果匹配不到 HUNK 页面。
- **BOY STUDIO**：`boy-studio.com` 官方配信站，路由前缀 `BOY`；公开详情 `/videos/<数字ID>/` 可解析品番、厂牌、系列、分类、模特、配信日、时长、简介、封面与剧照，所有厂牌作品共用同一详情结构。站内搜索 `/videos/?q=` 只按标题/系列/标签/模特匹配，不按品番匹配；`BOY-709` 这类本页可用的 `BOY` 品番会先尝试官网，找不到时回退标题搜索（标题带 `!` / `！` 等标点时自动去标点重试），也可直接粘贴 `/videos/5458/` 详情 URL 导入。`Honey Go Round-238` 等复合品番按页面原样保留，不会伪造成 `BOY`。
- **STR8 BOYS**：官方域名是 `str8boys2023.com`（`str8boys.com` 是旧域名）。公开搜索 `/Store/list.php?keywords=`、详情 `/Store/detail.php?did=`；年龄确认使用 Cookie `AGEAUTH=1`，适配器会自动携带。解析品番（如 `SBM-0688`）、标题、系列、分类、厂牌 `STR8 BOYS`、公开日、时长、简介、封面与剧照；支持按 `SBM` / `SBN` / `SBI` / `SBK` / `SBC` / `SBA` / `SBT` 番号搜索和详情 URL 导入。HUNK CHANNEL 已有的 `SB-M` / `SBM` 系列路由保持不变；官方站当前目录中不存在的旧 SBA 条目只能保留 GVDB 线索，不能从官网补全。
- **KO TUBE**：KO 官方配信站，独立来源 `kotube`（默认启用）。入口 `/` 为年龄确认页，需先 GET `/top` 取得 `KO_TUBE_PC` 公开 cookie；搜索 `/search/index?kw=...&sk=0` 会 302 到 `/search/result/keep:1`，必须逐跳保存 cookie 才能保留检索条件。站内**只支持标题关键词搜索，不支持按品番检索**（`KG532`、`KT-95964` 实测 0 件）；`KT-<单品ID>` 可由 `/product/index/<id>` 直接取详情，`KG532` 等套餐品番需 URL 导入或先经标题搜索取到 `/package/index/<id>`。可解析标题、封面、剧照、演员、メーカー、レーベル、DVD 发售年月、时长、标签与简介；套餐页缺少演员/标签/时长时保持空值。路由前缀仅 `KT`，不要把 KO VIDEO 的 K* 前缀加到 KO TUBE。
- **Men's Rush.TV**：公开 `top.php`、搜索 `/list.php?keyword=`、详情 `/single.php?id=<编号>_DL`；ID 带 `_DL`，code 去掉后缀。可解析标题、厂牌（メーカー）、演员、标签、简介、时长、封面与剧照；发行日、系列、导演、评分未公开。路由前缀 `MR / GT / TOU / RSA / CAPY / BOB`；`RSA-061_DL`、`CAPY-833_DL` 这类文件名会归一为 `RSA-061` / `CAPY-833`，`_DL` 不会成为标题或阻止自动选中文档。BOB 是 Men's Rush 配信的 BOB 系列（BOB-132 / 133 / 146 / 195 等均可在站内查到），不是 Comma Vision 的 Boob City 品番。站点还代销的 JUS/GONA/HAR/FANS 等其他厂牌默认不纳入路由，避免与各自官网重复；CAPY 因 HUNK 查不到时可由 Men's Rush 补到数据，故纳入路由。
- **駿河屋 Surugaya**：分销商来源，搜索 `/search?category=&search_word=`、详情 `/product/detail/<商品ID>`，用公开年龄 Cookie 进入；可解析标题、メーカー、型番、管理番号、发售日、定価、售价、状态、分类、封面与 JAN（仅详情存在时）。当前本机访问 www.suruga-ya.jp 被 Cloudflare 人机校验 403 拦截，适配器保留但默认关闭；fixtures 基于公开索引真实商品字段与公开 scraper 选择器重建，不是原始页面快照。无演员/导演/系列/评分，样例图仅主封面。若启用，其 codePrefixes 会与 KO/HUNK/GAMES/COAT 等官网重叠用于补全。
- **まんだらけ Mandarake**：公开成人二手目录，先 GET `www.mandarake.co.jp/index2.html` 取公开 cookie 后访问 `order.mandarake.co.jp/order/listPage/list?keyword=` 与详情；只按标题关键词检索（`ゲイDVD` / まんだらけ / Mandarake），站点没有番号/メーカー/型番/发售日/演员字段，`code` 恒为空，不参与按番号路由，也不会自动选中（只能作为候选补充标题/封面/价格/店铺/库存/分类标签）。默认启用，仅在手动关键词搜索或文件名标题含上述关键词时参与。
- **GAMES VIDEO**：公开搜索 `/search.php?s=&fromSearch=on` 与详情 `/dvd_detail.php?code=`；支持番号、标题、演员名查询，解析发行日/时长/演员/系列/封面/剧照。搜索只取第一页 30 条；旧作无演员区时保持为空。
- **ACCEED**：公开搜索 `/search.php?s=` 卡片字段（番号、标题、封面、演员、标签、简介）；详情页当前 302 跳转会员登录，因此 `fetchDetail` 回退公开搜索卡片，发行日/时长/系列/样例图缺失，不伪造。公开卡片统一归属 `studio` / `label = ACCEED`；厂牌分组时若旧记录 `studio` / `label` 为空，会按 `ACSM` / `ACST` / `ACD` / `OCON` 前缀或 `acceed_official` 来源推断为 `ACCEED`，不再落入「未分类厂牌」。路由前缀已覆盖 `ACST` / `ACSM` / `ACD` / `OCON`：ACD 为旧 DVD 番号，ACSM/ACST 为现行编号，三者不能按同号硬合并（例如 ACSM271、ACSM272 是不同作品）；同一作品的多个番号只采用 GVDB/GVWiKi 的 `raw.codes` 交叉记录，展示如 `ACST044 + ACD-028`、`ACSM278 + ACSM276 + ACD276`。
- **真夏の夜の淫夢Wiki**：`wiki.yjsnpi.nu` MediaWiki 来源，REST 搜索 + `本編` 模板解析；补充旧作品番、厂牌、系列、发售日、时长、出演者与 DVD 图片。该来源默认启用，可按需关闭。
- **COAT 官方**：当前为 CLUB CK 会员限定，匿名仅能访问公开首页与公告页；商品列表/详情 302 跳转登录后，适配器只从公开页面给出番号、标题、封面等可确认字段，演员/系列/发行日等缺失。HTTPS 证书过期，默认使用 HTTP 入口，不忽略证书校验错误。
- **GVDB**：无独立作品页，按 WordPress 搜索 `?s=` 的演员卡 `Works:` 聚合作品；只保留与查询番号/别名精确匹配的作品，不把演员头像当封面。仅能提供番号、标题、发行年月、厂牌标签与演员艺名；`releaseDate` 保持 null，`raw.releaseMonth` 记录 `YYYY-MM`，封面/剧情/时长/评分缺失。只取搜索第一页演员卡。站点可能返回 403 或 Imunify360 人机校验页；识别后该来源熔断约 5 分钟，其他来源继续检索，恢复后可自动再次使用。
- **JAPAN PICTURES**：入口页公开；官方商店 `store.japan-pic.com` HTTPS 证书过期、www/apex 域名不匹配，按约定不忽略证书校验错误，当前匿名不可达。适配器默认禁用，证书恢复后可在设置中开启；启用后若商店仍不可达会抛明确错误。
- **FIELD EXPRESS**：公开页无演员/标签；DVD 无发行日，VOD 通常只有年份（存 `raw.releaseYear`）；番号以公开 slug（如 `ath08d`）直查详情，关键词搜索不索引 slug。
- **BRAVO WORKS**：Wix 站无公开搜索接口；`BR-###` 番号可直取全部作品详情，关键词搜索只能筛选 6 个公开目录页可见的约 152 部，完整检索请用番号。旧番号 `BRV###` 会按同号归一到 `BR-###`（如 `BRV099 → BR-099`）。公开页无演员/标签/系列。
- **EXFEED**：入口年龄确认用公开 cookie 进入；详情公开但无演员/导演/厂牌/评分；站点路径拼写为 `/datail?pid=...`。
- **NS-CH**：WordPress 介绍站，匿名详情正文为空，元数据走公开 REST；`NS-####` 作品外链的 HUNK 官方公开页补全剧情/发行日/时长/封面/样例图；本站没有结构化演员表，仅从标题/分类做保守匹配；FC2 卡片没有 NS 番号、不触发补全。
- **JUSTICE / GUILTY**：公开 WordPress 站；发行日/时长/演员从正文和标题解析，解析不到时保持 null/空；站点不提供导演/评分。番号按 `JUSTICE5TH18` / `GUILTY4TH06` 归一，文件名中的 `JUSTICE18(5th)` / `GUILTY06(4th)` 自动识别。
- **海鳴館**：1998 年风格静态站（Shift_JIS），无站内搜索/CGI；`DVD###`、`HOMANVIDEO##` 直查详情，其他番号/标题通过公开目录本地过滤后补全。仅提供标题、时长、简介、封面、价格/品牌；无演员名、发行日、系列、多张样例图。
- 所有来源均不处理登录、CAPTCHA 或付费内容；抓取失败会记录在文件错误信息中，不影响其他来源；各来源默认串行限速约 900ms。
- 封面格式跟随来源（GV WiKi 多为 WebP，KO VIDEO 多为 JPEG）；NFO 中记录实际文件名。极端情况下媒体服务器若不支持 WebP 海报，可在设置里关闭封面下载。
- 作品简介为来源站原文（日文），本版本不提供机器翻译。
- 重命名/移动只有用户在设置页显式启用后才会执行；默认仅写旁路 NFO/图片，不改动影片位置。目标目录已有同名文件时会追加 ` (2)`、` (3)`，不覆盖已有文件；跨盘移动先复制并保留时间戳，成功后才删除源文件。整理前旧旁路输出会备份到 `data/backups/`，失败时回滚已移动影片与旁路文件。
- 仅保存站点公开的演员艺名，不收集任何私人身份信息。

## 开发文档

- [`docs/API.md`](docs/API.md)：HTTP API、文件状态机与 GUI 信息架构。
- [`docs/CONTRACT.md`](docs/CONTRACT.md)：目录边界、Provider 接口与 NormalizedWork 数据结构。
- [`docs/SOURCES_BATCH1.md`](docs/SOURCES_BATCH1.md)：第一批新增来源（HUNK/ACCEED/GAMES VIDEO/COAT/GVDB）适配器契约与实测路由说明。
- [`docs/SOURCES_BATCH2.md`](docs/SOURCES_BATCH2.md)：第二批官网（JAPAN PICTURES/FIELD EXPRESS/BRAVO/EXFEED/NS-CH/JUSTICE/海鳴館）适配器契约与实测路由说明。
- [`docs/SOURCES_BATCH3.md`](docs/SOURCES_BATCH3.md)：第三批来源（Men's Rush.TV / 駿河屋 Surugaya / まんだらけ Mandarake）路由、字段与限制说明。
- [`docs/SOURCES_BATCH4.md`](docs/SOURCES_BATCH4.md)：KO TUBE 来源（标题搜索/cookie/URL 导入）与 STR8 BOYS 经 HUNK CHANNEL 代销的适配说明。
- [`docs/QA_REPORT.md`](docs/QA_REPORT.md)：独立 QA 审计报告（9 个缺陷均已修复并转为回归测试；2 项低风险纵深防御建议）。

## 目录结构

```text
gvscraper/
├─ src/
│  ├─ server.js / app.js        HTTP 服务、路由、静态资源、图片代理
│  ├─ service.js                搜索/选择/应用/任务/设置业务逻辑
│  ├─ scan.js / parser.js       媒体扫描、文件名解析
│  ├─ match.js / merge.js       候选评分与跨来源元数据补全
│  ├─ organize.js               重命名/移动/独立作品文件夹的模板、清理与目标计算
│  ├─ parts.js                  多部影片分部识别、标题剥离与自动分部后缀
│  ├─ localize.js / tag-glossary.js
│  │                             标签本地汉化引擎与可扩展的日→中词典
│  ├─ images.js                 来源默认/占位封面图识别与清洗
│  ├─ cache.js                  跨搜索 TTL 缓存（provider 实例共享）
│  ├─ fs-picker.js              系统原生目录选择窗口调用
│  ├─ open-path.js              用系统默认程序打开影片/所在文件夹
│  ├─ export.js                 NFO/海报/剧照与备份
│  ├─ db.js                     SQLite schema 与查询
│  ├─ http.js / bridge.js / pyfetch.py / pyfetch_worker.py
│  │                             串行限速 HTTP 客户端与可选长驻 Python 网络桥
│  ├─ providers/                21 个来源适配器（hunk/gamesvideo/acceed/coat/japanpictures/field1/bravo/boystudio/str8boys/exfeed/mensrush/nsch/justice/kaimeikan/kocompany/kotube/surugaya/mandarake/inmu/gvwiki/gvdb）+ routing.js
│  └─ web/                      index.html / styles.css / app.js
├─ tests/                       离线单元与 API 集成测试 + fixtures
├─ scripts/                     gvscraper-tray.vbs / gvscraper-tray.ps1（Windows 托盘启动器）
├─ assets/                      gvscraper.svg / gvscraper.ico / gvscraper-256.png / gvscraper-512.png
├─ docs/
├─ data/                        运行时生成（已 gitignore）
└─ 启动 GVScraper.bat
```
