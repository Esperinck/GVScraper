# GVScraper

本地优先的日本成人 GV 元数据刮削器。提供中文 Web 界面：扫描本地影片，检索来源，人工确认候选后写入 Kodi / Emby / Jellyfin 可读的 NFO、海报与剧照。
让小哥哥们住进温暖的家吧！

## 运行

要求 Node.js 22.5+；可选 Python 3.8+（用于系统代理和网络桥）。

```powershell
npm start
```

Windows 下也可以双击 `GVScraper.bat` 以托盘模式启动。浏览器默认打开 `http://127.0.0.1:8765`。

## 使用

1. 「概览」添加媒体目录并扫描。
2. 在「文件库」搜索候选、确认作品。
3. 选用候选后「应用」，写入 NFO、封面和剧照。
4. 在「设置」控制数据源、匹配阈值、命名、移动和整理选项。

数据源可在设置页独立开关，并支持分组总开关；具体来源以设置页为准。

## 数据

默认数据目录为 `data/`，包含 SQLite 数据库、缓存和备份；可用 `--data-dir` 或环境变量 `GVSCRAPER_DATA_DIR` 指定。`data/` 不会提交到 GitHub。

## 开发

```powershell
npm test
npm run sync:github      # 同步无本地数据的镜像
npm run publish:github   # 同步并推送 GitHub
```

## 使用须知

- 请勿在微博、微信等中国大陆地区的公共社交平台上宣传此项目
- 用户在使用本软件时，请遵守当地法律法规
- 禁止将本软件用于商业用途

## 许可

GPL-3.0，见 `LICENSE`。
