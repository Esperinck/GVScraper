import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { VIDEO_EXTENSIONS } from "./config.js";
import { nowIso } from "./db.js";
import { parseFilename } from "./parser.js";

const IGNORED_DIRS = new Set([
  "@eadir",
  "#recycle",
  "$recycle.bin",
  "system volume information",
  "node_modules",
  ".git",
  ".gvscraper_trash",
  "__macosx",
]);
const CASE_INSENSITIVE_PATHS = process.platform === "win32" || process.platform === "darwin";

export function isVideoFile(filename) {
  if (!filename || filename.startsWith("._")) return false;
  return VIDEO_EXTENSIONS.has(path.extname(filename).toLowerCase());
}

function sameStat(existing, stat) {
  return Number(existing.size) === Number(stat.size) && Number(existing.mtime) === Math.round(stat.mtimeMs);
}

/**
 * 扫描一个或多个根目录；只读媒体文件元数据，不读取视频内容、不移动文件。
 * progress 事件：{type:'found'|'processed'|'error', total?, current?, error?}
 */
export async function scanRoots(store, roots, { onProgress = () => {}, isCancelled = () => false } = {}) {
  const totals = { found: 0, added: 0, updated: 0, skipped: 0, removed: 0, errors: 0 };
  const now = nowIso();

  for (const root of roots) {
    if (isCancelled()) break;
    let rootStat;
    try {
      rootStat = await fsp.stat(root.path);
    } catch (error) {
      totals.errors += 1;
      onProgress({ type: "error", error: `目录不可访问：${root.path}（${error.message}）` });
      continue;
    }
    if (!rootStat.isDirectory()) {
      totals.errors += 1;
      onProgress({ type: "error", error: `不是目录：${root.path}` });
      continue;
    }

    const stack = [root.path];
    while (stack.length && !isCancelled()) {
      const dir = stack.pop();
      let entries;
      try {
        entries = await fsp.readdir(dir, { withFileTypes: true });
      } catch (error) {
        totals.errors += 1;
        onProgress({ type: "error", error: `无法读取目录 ${dir}：${error.message}` });
        continue;
      }
      entries.sort((a, b) => a.name.localeCompare(b.name, "ja"));
      for (const entry of entries) {
        if (isCancelled()) break;
        const fullPath = path.join(dir, entry.name);
        if (entry.isSymbolicLink()) continue;
        if (entry.isDirectory()) {
          if (!IGNORED_DIRS.has(entry.name.toLowerCase())) stack.push(fullPath);
          continue;
        }
        if (!entry.isFile() || !isVideoFile(entry.name)) continue;

        totals.found += 1;
        onProgress({ type: "found", total: totals.found, current: entry.name });

        try {
          const stat = await fsp.stat(fullPath);
          const existing = CASE_INSENSITIVE_PATHS
            ? store.db.prepare("SELECT * FROM files WHERE path = ? COLLATE NOCASE").get(fullPath)
            : store.db.prepare("SELECT * FROM files WHERE path = ?").get(fullPath);
          let outcome;
          if (existing && sameStat(existing, stat)) {
            // Windows 大小写重命名后路径字符串变化，但仍是同一文件：沿用索引并刷新路径。
            if (existing.root_id !== root.id || existing.path !== fullPath || existing.filename !== entry.name || existing.dir !== dir) {
              store.db
                .prepare("UPDATE files SET root_id = ?, path = ?, dir = ?, filename = ?, updated_at = ? WHERE id = ?")
                .run(root.id, fullPath, dir, entry.name, nowIso(), existing.id);
            }
            totals.skipped += 1;
            outcome = "skipped";
          } else {
            const parsed = parseFilename(entry.name);
            const mtime = Math.round(stat.mtimeMs);
            if (existing) {
              store.db
                .prepare(
                  `UPDATE files SET
                     root_id = ?, path = ?, dir = ?, filename = ?, ext = ?, size = ?, mtime = ?,
                     duration_seconds = NULL,
                     code = ?, parsed_title = ?, parsed_actors_json = ?,
                     match_status = 'unmatched', confidence = 0, candidates_json = NULL,
                     matched_work_id = NULL, error = NULL,
                     nfo_path = NULL, poster_path = NULL, fanart_path = NULL,
                     nfo_written = 0, poster_written = 0, fanart_written = 0, applied_at = NULL,
                     scanned_at = ?, updated_at = ?
                   WHERE id = ?`,
                )
                .run(
                  root.id,
                  fullPath,
                  dir,
                  entry.name,
                  path.extname(entry.name).toLowerCase(),
                  Number(stat.size),
                  mtime,
                  parsed.code,
                  parsed.title,
                  JSON.stringify(parsed.actors),
                  now,
                  now,
                  existing.id,
                );
              totals.updated += 1;
              outcome = "updated";
            } else {
              store.db
                .prepare(
                  `INSERT INTO files (
                     root_id, path, dir, filename, ext, size, mtime, code, parsed_title,
                     parsed_actors_json, match_status, confidence, scanned_at, updated_at
                   ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'unmatched', 0, ?, ?)`,
                )
                .run(
                  root.id,
                  fullPath,
                  dir,
                  entry.name,
                  path.extname(entry.name).toLowerCase(),
                  Number(stat.size),
                  mtime,
                  parsed.code,
                  parsed.title,
                  JSON.stringify(parsed.actors),
                  now,
                  now,
                );
              totals.added += 1;
              outcome = "added";
            }
          }
          onProgress({ type: "processed", total: totals.found, current: entry.name, outcome });
        } catch (error) {
          totals.errors += 1;
          onProgress({ type: "error", error: `${entry.name}：${error.message}`, current: entry.name });
        }
      }
    }

    // 清理该根目录下已不存在的文件索引。
    if (!isCancelled()) {
      const indexed = store.db.prepare("SELECT id, path FROM files WHERE root_id = ?").all(root.id);
      for (const row of indexed) {
        if (!fs.existsSync(row.path)) {
          store.db.prepare("DELETE FROM files WHERE id = ?").run(row.id);
          totals.removed += 1;
        }
      }
      store.db.prepare("UPDATE roots SET last_scan_at = ? WHERE id = ?").run(nowIso(), root.id);
    }
  }
  return totals;
}
