import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const APP_ROOT = path.resolve(__dirname, "..");
export const WEB_ROOT = path.join(APP_ROOT, "src", "web");
export const VERSION = "1.0.0";
export const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

export const VIDEO_EXTENSIONS = new Set([
  ".mp4",
  ".mkv",
  ".avi",
  ".wmv",
  ".mov",
  ".m4v",
  ".ts",
  ".flv",
  ".rmvb",
  ".webm",
  ".mpg",
  ".mpeg",
]);

export const DEFAULT_SETTINGS = {
  providers: {
    hunk_channel: { enabled: true },
    games_video: { enabled: true },
    acceed_official: { enabled: true },
    achilles_matrix: { enabled: true },
    coat_official: { enabled: true },
    // 官网商店 HTTPS 证书过期，当前匿名不可达；保留适配器，默认关闭，证书恢复后可手动开启。
    japan_pictures: { enabled: false },
    field1: { enabled: true },
    bravo_works: { enabled: true },
    exfeed: { enabled: true },
    mensrush: { enabled: true },
    ns_ch: { enabled: true },
    onacolle: { enabled: true },
    justice: { enabled: true },
    kaimeikan: { enabled: true },
    gvwiki: { enabled: true },
    kocompany: { enabled: true },
    kotube: { enabled: true },
    ko_shop: { enabled: true },
    ck_download: { enabled: true },
    // 骏河屋当前对本机匿名访问返回 Cloudflare 人机校验 403；保留适配器，默认关闭，可在网络可访问后手动开启。
    surugaya: { enabled: false },
    mandarake: { enabled: true },
    inmu_wiki: { enabled: true },
    boy_studio: { enabled: true },
    str8boys: { enabled: true },
    gvdb: { enabled: true },
  },
  providerGroups: {
    japan: { enabled: true },
  },
  localPort: 8765,
  lanAccess: false,
  ckDownloadLoginId: "",
  ckDownloadPassword: "",
  requestDelayMs: 900,
  gvwikiSearchIntervalMs: 8000,
  minAutoScore: 0.9,
  downloadPoster: true,
  downloadFanart: false,
  translateTags: true,
  renameEnabled: false,
  renameTemplate: "{code} - {title}{partSuffix}",
  renameMaxLength: 150,
  stripTitlePromotions: true,
  moveEnabled: false,
  moveToDir: "",
  folderPerWork: false,
  folderTemplate: "{code} {title}",
  folderGroupBy: "none",
  folderGroupPath: [],
  folderSeriesSubfolder: false,
};

export function resolvePaths(dataDir) {
  const resolved = path.resolve(
    dataDir || process.env.GVSCRAPER_DATA_DIR || path.join(APP_ROOT, "data"),
  );
  return {
    dataDir: resolved,
    dbPath: path.join(resolved, "gvscraper.db"),
    backupsDir: path.join(resolved, "backups"),
    imageCacheDir: path.join(resolved, "cache", "images"),
    customCoversDir: path.join(resolved, "custom-covers"),
  };
}

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function deepMerge(base, patch) {
  if (!isPlainObject(patch)) return base;
  const out = { ...base };
  for (const [key, value] of Object.entries(patch)) {
    if (isPlainObject(value) && isPlainObject(out[key])) {
      out[key] = deepMerge(out[key], value);
    } else if (value !== undefined) {
      out[key] = value;
    }
  }
  return out;
}
