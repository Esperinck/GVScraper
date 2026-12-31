import fsp from "node:fs/promises";
import path from "node:path";
import { AppError } from "./errors.js";
import { nowIso } from "./db.js";
import { buildOrganizationPlan, canonicalGroupLabel, choosePreferredCode } from "./organize.js";
import { isPlaceholderImageUrl, normalizeImageContentType } from "./images.js";

const MIME_TO_EXT = {
  "image/jpeg": ".jpg",
  "image/jpg": ".jpg",
  "image/pjpeg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
  "image/gif": ".gif",
  "image/avif": ".avif",
};

function xmlSafe(value) {
  return String(value ?? "")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function actorName(actor) {
  return typeof actor === "string" ? actor : actor?.name || "";
}

/** 生成 Kodi/Emby/Jellyfin 可读的 movie NFO。 */
export function buildNfo(work, { posterFilename = null, fanartFilename = null, groupSettings = {} } = {}) {
  const preferredCode = choosePreferredCode(work) || work.code || "";
  const lines = [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    "<movie>",
    `  <title>${xmlSafe(work.title)}</title>`,
    `  <originaltitle>${xmlSafe(work.originalTitle || work.title)}</originaltitle>`,
    `  <sorttitle>${xmlSafe(`${preferredCode} ${work.title || ""}`.trim())}</sorttitle>`,
    `  <plot>${xmlSafe(work.plot || "")}</plot>`,
  ];
  if (work.releaseDate) {
    // Kodi 认 <releasedate>，Emby 主要认 <premiered>，两边都写。
    lines.push(`  <releasedate>${xmlSafe(work.releaseDate)}</releasedate>`);
    lines.push(`  <premiered>${xmlSafe(work.releaseDate)}</premiered>`);
  }
  if (Number.isFinite(Number(work.runtime)) && work.runtime !== null) {
    lines.push(`  <runtime>${Number(work.runtime)}</runtime>`);
  }
  // 厂商（工作室）去重归一：KO-VIDEO / KO / KO COMPANY / KOカンパニー 统一成同一个名字；
  // 厂牌与厂商归一后同名时不重复写 <label>。
  const studioName = canonicalGroupLabel(work.studio, groupSettings);
  const labelName = canonicalGroupLabel(work.label, groupSettings);
  if (studioName) lines.push(`  <studio>${xmlSafe(studioName)}</studio>`);
  if (labelName && labelName !== studioName) lines.push(`  <label>${xmlSafe(labelName)}</label>`);
  const seriesName = String(work.series ?? "").trim();
  if (seriesName && seriesName !== "-") {
    lines.push("  <set>", `    <name>${xmlSafe(seriesName)}</name>`, "  </set>");
  }
  if (work.director) lines.push(`  <director>${xmlSafe(work.director)}</director>`);
  for (const actor of work.actors || []) {
    const name = actorName(actor).trim();
    if (!name) continue;
    const thumb = typeof actor === "object" && actor ? String(actor.thumb || "").trim() : "";
    lines.push("  <actor>", `    <name>${xmlSafe(name)}</name>`);
    if (thumb) lines.push(`    <thumb>${xmlSafe(thumb)}</thumb>`);
    lines.push("    <type>Actor</type>", "  </actor>");
  }
  for (const tag of work.tags || []) {
    const name = String(tag || "").trim();
    if (name) lines.push(`  <genre>${xmlSafe(name)}</genre>`);
  }
  if (preferredCode) lines.push(`  <num>${xmlSafe(preferredCode)}</num>`);
  if (work.rating !== null && work.rating !== undefined && Number.isFinite(Number(work.rating))) {
    const rating = Math.max(0, Math.min(10, Number(work.rating)));
    // Kodi/Emby 顶层 <rating> 约定为 0–10；<ratings> 中保留来源的 0–5 制。
    const ratingTen = Math.round(rating * 20) / 10;
    lines.push(`  <rating>${ratingTen}</rating>`);
    lines.push(
      "  <ratings>",
      '    <rating name="GVScraper" max="5" default="true">',
      `      <value>${rating}</value>`,
      "    </rating>",
      "  </ratings>",
    );
  }
  if (work.source) {
    lines.push(`  <uniqueid type="${xmlSafe(work.source)}" default="true">${xmlSafe(work.externalId || work.sourceUrl || "")}</uniqueid>`);
  }
  if (work.sourceUrl) lines.push(`  <website>${xmlSafe(work.sourceUrl)}</website>`);
  if (posterFilename) lines.push(`  <thumb aspect="poster">${xmlSafe(posterFilename)}</thumb>`);
  if (fanartFilename) {
    lines.push("  <fanart>", `    <thumb>${xmlSafe(fanartFilename)}</thumb>`, "  </fanart>");
  }
  lines.push("</movie>", "");
  return lines.join("\n");
}

export function nfoPathForFile(file) {
  const base = file.path.slice(0, file.path.length - file.ext.length);
  return `${base}.nfo`;
}

/**
 * 仅替换 NFO 中已有的 <genre> 标签列表，保留其余字段与手动修改。
 * 返回 null 表示文件不是有效的 <movie> NFO。
 */
export function replaceNfoGenres(xmlText, tags) {
  const text = String(xmlText ?? "");
  const newline = text.includes("\r\n") ? "\r\n" : "\n";
  const names = [];
  for (const tag of tags || []) {
    const name = String(tag ?? "").trim();
    if (name && !names.includes(name)) names.push(name);
  }
  const lines = text.split(/\r?\n/);
  const genreLines = names.map((name) => `  <genre>${xmlSafe(name)}</genre>`);
  const genreIndexes = [];
  for (let i = 0; i < lines.length; i += 1) {
    if (/^\s*<genre>[^<]*<\/genre>\s*$/.test(lines[i])) genreIndexes.push(i);
  }
  const existing = genreIndexes.map((i) => lines[i].trim());
  if (existing.length === genreLines.length && existing.every((line, i) => line === genreLines[i].trim())) {
    return text;
  }
  if (genreIndexes.length) {
    const first = genreIndexes[0];
    const rest = new Set(genreIndexes.slice(1));
    const out = [];
    for (let i = 0; i < lines.length; i += 1) {
      if (i === first) out.push(...genreLines);
      else if (!rest.has(i)) out.push(lines[i]);
    }
    return out.join(newline);
  }
  const closeIndex = lines.findLastIndex((line) => /^\s*<\/movie>\s*$/.test(line));
  if (closeIndex === -1) return null;
  lines.splice(closeIndex, 0, ...genreLines);
  return lines.join(newline);
}

async function fetchImageBytes(http, url, warnings, label) {
  if (!url || isPlaceholderImageUrl(url)) return null;
  try {
    const result = await http.buffer(url, {
      delayMs: 150,
      maxBytes: 15 * 1024 * 1024,
      headers: { Referer: `${new URL(url).origin}/`, Accept: "image/avif,image/webp,image/*,*/*;q=0.8" },
    });
    const type = normalizeImageContentType(result.contentType, result.buffer);
    if (!type.startsWith("image/") || type === "image/svg+xml") {
      warnings.push(`${label}下载失败：返回内容不是受支持的图片 (${type || "unknown"})`);
      return null;
    }
    const ext = MIME_TO_EXT[type];
    if (!ext) {
      warnings.push(`${label}下载失败：暂不支持 ${type}`);
      return null;
    }
    return { buffer: result.buffer, ext };
  } catch (error) {
    warnings.push(`${label}下载失败：${error.message}`);
    return null;
  }
}

async function backupExisting(targets, backupRoot, fileId) {
  const existing = [];
  for (const target of new Set((targets || []).filter(Boolean))) {
    try {
      await fsp.access(target);
      existing.push(target);
    } catch {
      // not existing
    }
  }
  if (!existing.length) return { backupDir: null, backups: new Map() };
  const backupDir = path.join(backupRoot, `${Date.now()}-${Math.random().toString(36).slice(2, 7)}-file-${fileId}`);
  await fsp.mkdir(backupDir, { recursive: true });
  const used = new Map();
  const backups = new Map();
  for (const target of existing) {
    let name = path.basename(target);
    const n = (used.get(name) || 0) + 1;
    used.set(name, n);
    if (n > 1) name = `${n}-${name}`;
    const backupPath = path.join(backupDir, name);
    await fsp.copyFile(target, backupPath);
    backups.set(target, backupPath);
  }
  return { backupDir, backups };
}

let tempFileSeq = 0;

function temporarySiblingPath(target, label) {
  const dir = path.dirname(target);
  const random = Math.random().toString(36).slice(2, 8);
  // 临时文件名必须短：SMB/NAS 常限制文件名 255 字节，若把长目标名再拼上时间戳/后缀，
  // 会超过限制并以 ENOENT/ENAMETOOLONG 失败。
  return path.join(dir, `.gvscraper-${label}-${process.pid}-${Date.now()}-${++tempFileSeq}-${random}.tmp`);
}

async function atomicWrite(target, data) {
  const tmp = temporarySiblingPath(target, "write");
  try {
    await fsp.writeFile(tmp, data);
    await fsp.rm(target, { force: true });
    await fsp.rename(tmp, target);
  } catch (error) {
    await fsp.rm(tmp, { force: true }).catch(() => {});
    throw error;
  }
}

function samePath(left, right) {
  const a = path.resolve(left);
  const b = path.resolve(right);
  return process.platform === "win32" || process.platform === "darwin" ? a.toLowerCase() === b.toLowerCase() : a === b;
}

async function fileExists(target) {
  try {
    await fsp.access(target);
    return true;
  } catch {
    return false;
  }
}

async function collectGeneratedArtwork(dir, baseName) {
  const out = [];
  try {
    const escaped = baseName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const pattern = new RegExp(`^${escaped}-(?:poster|fanart)\\.(?:jpe?g|png|webp|gif|avif)$`, "i");
    for (const entry of await fsp.readdir(dir, { withFileTypes: true })) {
      if (entry.isFile() && pattern.test(entry.name)) out.push(path.join(dir, entry.name));
    }
  } catch {
    // 目录不可读时交给后续 mkdir/写入报错。
  }
  return out;
}

async function resolveVideoTargetPath({ store, fileId, sourcePath, desiredPath }) {
  if (desiredPath === sourcePath) return sourcePath;
  const ext = path.extname(desiredPath);
  const base = desiredPath.slice(0, desiredPath.length - ext.length);
  const otherRows = store.db.prepare("SELECT id, path FROM files WHERE id != ?").all(fileId);
  for (let index = 0; index < 1000; index += 1) {
    const candidate = index === 0 ? desiredPath : `${base} (${index + 1})${ext}`;
    if (otherRows.some((item) => samePath(item.path, candidate))) continue;
    const exists = await fileExists(candidate);
    if (exists && !samePath(candidate, sourcePath)) continue;
    return candidate;
  }
  throw new AppError(409, "NAME_COLLISION", "目标目录中同名文件过多，无法确定唯一的新文件名");
}

async function moveVideoFile(sourcePath, targetPath) {
  if (sourcePath === targetPath) return false;
  const stat = await fsp.stat(sourcePath);
  // Windows 仅大小写不同的重命名：先改成临时名，避免目标被视为“已存在”。
  if (samePath(sourcePath, targetPath)) {
    const temp = temporarySiblingPath(sourcePath, "move");
    await fsp.rename(sourcePath, temp);
    try {
      await fsp.rename(temp, targetPath);
    } catch (error) {
      await fsp.rename(temp, sourcePath).catch(() => {});
      throw error;
    }
    return true;
  }
  try {
    await fsp.rename(sourcePath, targetPath);
    return true;
  } catch (error) {
    if (error?.code !== "EXDEV") throw error;
    // 跨盘符移动：复制到目标位置并保留时间戳，成功后再删除源文件。
    try {
      await fsp.copyFile(sourcePath, targetPath);
      await fsp.utimes(targetPath, stat.atime, stat.mtime);
      await fsp.unlink(sourcePath);
      return true;
    } catch (copyError) {
      await fsp.rm(targetPath, { force: true }).catch(() => {});
      throw copyError;
    }
  }
}

function isWithinDirectory(parentPath, childPath) {
  const normalize = (value) => {
    const resolved = path.resolve(value);
    return process.platform === "win32" || process.platform === "darwin" ? resolved.toLowerCase() : resolved;
  };
  const relative = path.relative(normalize(parentPath), normalize(childPath));
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
}

function rootIdForTarget(store, targetPath, baseDir, fallbackRootId) {
  const roots = store.db.prepare("SELECT id, path FROM roots ORDER BY length(path) DESC").all();
  const matched = roots.find((root) => isWithinDirectory(root.path, targetPath));
  if (matched) return matched.id;
  // 目标目录不属于任何已索引根目录：把目标基准目录加入索引，后续扫描/作品库仍能管理这些文件。
  const rootPath = path.resolve(baseDir);
  let row = store.db.prepare("SELECT id FROM roots WHERE path = ? COLLATE NOCASE").get(rootPath);
  if (!row) {
    const info = store.db.prepare("INSERT INTO roots(path, created_at) VALUES (?, ?)").run(rootPath, nowIso());
    row = { id: Number(info.lastInsertRowid) };
    store.addOperation("root", `自动添加整理目标目录：${rootPath}`, null, { rootId: row.id, automatic: true });
  }
  return row.id ?? fallbackRootId;
}

/**
 * 写入 NFO/海报/剧照，并可选按设置重命名/移动影片、建立作品独立文件夹。
 * 写入/移动前备份已有旁路输出；任一步失败会回滚旁路输出和已移动的影片，数据库保持原状态。
 */
export async function applyWorkToFile({ store, paths, http, fileId, work, options = {} }) {
  const row = store.db.prepare("SELECT * FROM files WHERE id = ?").get(fileId);
  if (!row) throw new AppError(404, "NOT_FOUND", "文件记录不存在");
  if (!work) throw new AppError(400, "NO_WORK", "尚未为该文件选择作品");
  const opts = {
    writeNfo: options.writeNfo !== false,
    downloadPoster: options.downloadPoster !== false,
    downloadFanart: options.downloadFanart === true,
    renameEnabled: options.renameEnabled === true,
    renameTemplate: options.renameTemplate,
    renameMaxLength: options.renameMaxLength,
    stripTitlePromotions: options.stripTitlePromotions,
    moveEnabled: options.moveEnabled === true,
    moveToDir: options.moveToDir,
    folderPerWork: options.folderPerWork === true,
    folderTemplate: options.folderTemplate,
    folderGroupBy: options.folderGroupBy,
    folderSeriesSubfolder: options.folderSeriesSubfolder === true,
    folderGroupPath: options.folderGroupPath,
    knownGroupLabels: options.knownGroupLabels,
    groupNames: options.groupNames,
    seriesLabelMap: options.seriesLabelMap,
    seriesCounts: options.seriesCounts,
  };
  if (!opts.writeNfo && !opts.downloadPoster && !opts.downloadFanart) {
    throw new AppError(400, "NOTHING_TO_WRITE", "没有启用任何输出（NFO/封面/剧照）");
  }
  const warnings = [];
  const plan = buildOrganizationPlan({ row, work, settings: opts });
  const oldBase = row.path.slice(0, row.path.length - row.ext.length);
  const oldBaseDir = path.dirname(row.path);
  const oldBaseName = path.basename(oldBase);

  let poster = null;
  let fanart = null;
  if (opts.downloadPoster) {
    if (row.custom_cover_path) {
      try {
        const buffer = await fsp.readFile(row.custom_cover_path);
        const type = normalizeImageContentType("", buffer);
        const ext = MIME_TO_EXT[type];
        if (!ext) throw new Error("上传文件不是受支持的图片");
        poster = { buffer, ext };
      } catch (error) {
        warnings.push(`自定义封面读取失败，已回退作品封面：${error.message || error}`);
      }
    }
    if (!poster && work.coverUrl) poster = await fetchImageBytes(http, work.coverUrl, warnings, "海报");
    else if (!poster) warnings.push("作品没有封面 URL，已跳过海报下载");
  }
  if (opts.downloadFanart) {
    const fanartUrl = work.fanartUrl || (work.sampleImages || []).find((u) => u && u !== work.coverUrl) || "";
    if (fanartUrl) fanart = await fetchImageBytes(http, fanartUrl, warnings, "剧照");
    else warnings.push("作品没有剧照 URL，已跳过剧照下载");
  }

  if (plan.videoChanged) await fsp.mkdir(plan.targetDir, { recursive: true });
  const targetVideoPath = plan.videoChanged
    ? await resolveVideoTargetPath({ store, fileId, sourcePath: row.path, desiredPath: plan.targetPath })
    : row.path;
  const targetDir = path.dirname(targetVideoPath);
  const targetBase = targetVideoPath.slice(0, targetVideoPath.length - row.ext.length);
  const targetBaseName = path.basename(targetBase);
  const nfoPath = `${targetBase}.nfo`;

  const posterPath = poster ? `${targetBase}-poster${poster.ext}` : null;
  const fanartPath = fanart ? `${targetBase}-fanart${fanart.ext}` : null;
  const targetsToWrite = [];
  let nfoContent = null;
  if (opts.writeNfo) {
  nfoContent = buildNfo(work, {
    posterFilename: posterPath ? path.basename(posterPath) : null,
    fanartFilename: fanartPath ? path.basename(fanartPath) : null,
    groupSettings: opts,
  });
    targetsToWrite.push({ target: nfoPath, data: Buffer.from(nfoContent, "utf8") });
  }
  if (posterPath) targetsToWrite.push({ target: posterPath, data: poster.buffer });
  if (fanartPath) targetsToWrite.push({ target: fanartPath, data: fanart.buffer });

  // 本软件生成的旧旁路文件（可能是上一个选用作品的海报/剧照）必须一起纳入备份：
  // 本次未启用的输出会归档后移除，避免媒体服务器继续识别到旧作品图片。
  const staleOutputs = new Set([nfoPath, row.nfo_path, row.poster_path, row.fanart_path].filter(Boolean));
  for (const oldArt of await collectGeneratedArtwork(oldBaseDir, oldBaseName)) staleOutputs.add(oldArt);
  for (const targetArt of await collectGeneratedArtwork(targetDir, targetBaseName)) staleOutputs.add(targetArt);
  const desiredTargets = new Set(targetsToWrite.map((t) => t.target));
  const { backupDir, backups } = await backupExisting(
    [...new Set([...staleOutputs, ...targetsToWrite.map((t) => t.target)])],
    paths.backupsDir,
    fileId,
  );
  const effectivePoster = posterPath || null;
  const effectiveFanart = fanartPath || null;
  const effectiveNfo = opts.writeNfo ? nfoPath : null;
  let videoMoved = false;
  const needsVideoMove = row.path !== targetVideoPath;
  try {
    for (const oldPath of staleOutputs) {
      if (!desiredTargets.has(oldPath)) await fsp.rm(oldPath, { force: true });
    }
    for (const { target, data } of targetsToWrite) {
      await atomicWrite(target, data);
    }
    if (needsVideoMove) {
      await moveVideoFile(row.path, targetVideoPath);
      videoMoved = true;
    }
    const newRootId = rootIdForTarget(store, targetVideoPath, plan.baseDir, row.root_id);
    const now = nowIso();
    store.db
      .prepare(
        `UPDATE files SET
           root_id = ?, path = ?, dir = ?, filename = ?, ext = ?,
           match_status = 'applied',
           nfo_path = ?, poster_path = ?, fanart_path = ?,
           nfo_written = ?, poster_written = ?, fanart_written = ?,
           applied_at = ?, updated_at = ?, error = NULL
         WHERE id = ?`,
      )
      .run(
        newRootId,
        targetVideoPath,
        targetDir,
        path.basename(targetVideoPath),
        row.ext,
        effectiveNfo,
        effectivePoster,
        effectiveFanart,
        effectiveNfo ? 1 : 0,
        effectivePoster ? 1 : 0,
        effectiveFanart ? 1 : 0,
        now,
        now,
        fileId,
      );
  } catch (error) {
    if (videoMoved) await moveVideoFile(targetVideoPath, row.path).catch(() => {});
    // 多文件输出不是原子的：任一步失败时回滚已写入/已移除的旁路文件，数据库状态保持原样。
    for (const { target } of targetsToWrite) {
      if (!backups.has(target)) await fsp.rm(target, { force: true }).catch(() => {});
    }
    for (const [target, backupPath] of backups) {
      try {
        await fsp.mkdir(path.dirname(target), { recursive: true });
        await fsp.copyFile(backupPath, target);
      } catch {
        // 回滚单文件失败不掩盖原始错误。
      }
    }
    throw error;
  }
  const outputs = { nfoPath: opts.writeNfo ? nfoPath : null, posterPath, fanartPath };
  const organization = {
    previousPath: row.path,
    targetPath: targetVideoPath,
    moved: !samePath(path.dirname(row.path), targetDir),
    renamed: path.basename(row.path) !== path.basename(targetVideoPath),
    folderName: plan.folderName || null,
    groupName: plan.groupName || null,
    groupPath: plan.groupPath || [],
    videoChanged: needsVideoMove,
  };
  store.addOperation(
    "apply",
    needsVideoMove
      ? `已应用并整理：${row.filename} → ${path.basename(targetVideoPath)}${warnings.length ? `（${warnings.length} 条警告）` : ""}`
      : `已应用：${row.filename}${warnings.length ? `（${warnings.length} 条警告）` : ""}`,
    fileId,
    { outputs, warnings, backupDir, workId: work.id, title: work.title, organization },
  );
  return { ok: true, outputs, backupDir: backupDir || null, warnings, organization };
}
