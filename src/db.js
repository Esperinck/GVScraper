import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { isPlaceholderImageUrl } from "./images.js";
import { stripSalesSuffix } from "./codes.js";

const SCHEMA = `
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
PRAGMA busy_timeout = 5000;

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS roots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  path TEXT NOT NULL UNIQUE COLLATE NOCASE,
  last_scan_at TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS works (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  source TEXT NOT NULL,
  source_name TEXT,
  external_id TEXT NOT NULL,
  source_url TEXT,
  code TEXT,
  title TEXT NOT NULL,
  original_title TEXT,
  plot TEXT,
  release_date TEXT,
  runtime INTEGER,
  studio TEXT,
  label TEXT,
  series TEXT,
  director TEXT,
  rating REAL,
  cover_url TEXT,
  fanart_url TEXT,
  sample_images_json TEXT,
  actors_json TEXT,
  tags_json TEXT,
  raw_json TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(source, external_id)
);

CREATE TABLE IF NOT EXISTS files (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  root_id INTEGER NOT NULL REFERENCES roots(id) ON DELETE CASCADE,
  path TEXT NOT NULL UNIQUE,
  dir TEXT NOT NULL,
  filename TEXT NOT NULL,
  ext TEXT NOT NULL,
  size INTEGER,
  mtime INTEGER,
  duration_seconds INTEGER,
  code TEXT,
  parsed_title TEXT,
  parsed_actors_json TEXT,
  match_status TEXT NOT NULL DEFAULT 'unmatched',
  confidence REAL NOT NULL DEFAULT 0,
  candidates_json TEXT,
  matched_work_id INTEGER REFERENCES works(id) ON DELETE SET NULL,
  error TEXT,
  nfo_path TEXT,
  poster_path TEXT,
  custom_cover_path TEXT,
  fanart_path TEXT,
  nfo_written INTEGER NOT NULL DEFAULT 0,
  poster_written INTEGER NOT NULL DEFAULT 0,
  fanart_written INTEGER NOT NULL DEFAULT 0,
  applied_at TEXT,
  scanned_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_files_root ON files(root_id);
CREATE INDEX IF NOT EXISTS idx_files_status ON files(match_status);
CREATE INDEX IF NOT EXISTS idx_files_work ON files(matched_work_id);
CREATE INDEX IF NOT EXISTS idx_files_code ON files(code);

CREATE TABLE IF NOT EXISTS operations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  type TEXT NOT NULL,
  message TEXT NOT NULL,
  file_id INTEGER,
  detail_json TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_operations_created ON operations(created_at);

-- 演员海报（头像）：从 GVDB 演员卡刮到的缩略图地址，按演员名存一条，供 NFO 的 actor/thumb 使用。
CREATE TABLE IF NOT EXISTS actor_images (
  name TEXT PRIMARY KEY,
  source TEXT,
  source_url TEXT,
  avatar_url TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
`;

export function nowIso() {
  return new Date().toISOString();
}

function safeJsonArray(text) {
  if (!text) return [];
  try {
    const value = JSON.parse(text);
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
}

function actorNames(actors) {
  return (Array.isArray(actors) ? actors : [])
    .map((actor) => (typeof actor === "string" ? actor : actor?.name))
    .map((name) => String(name || "").trim())
    .filter(Boolean);
}

export function workRowToPublic(row) {
  if (!row) return null;
  const actors = actorNames(safeJsonArray(row.actors_json));
  let raw = {};
  try {
    raw = row.raw_json ? JSON.parse(row.raw_json) : {};
  } catch {
    raw = {};
  }
  const codes = [];
  const addCode = (value) => {
    const code = String(value || "").trim();
    if (code && code !== "-" && !codes.includes(code)) codes.push(code);
  };
  addCode(row.code);
  if (Array.isArray(raw.codes)) raw.codes.forEach(addCode);
  return {
    id: row.id,
    source: row.source,
    sourceName: row.source_name || row.source,
    externalId: row.external_id,
    sourceUrl: row.source_url || "",
    code: row.code || "",
    title: row.title,
    originalTitle: row.original_title || row.title,
    plot: row.plot || "",
    releaseDate: row.release_date || null,
    runtime: row.runtime ?? null,
    studio: row.studio || "",
    label: row.label || "",
    series: row.series || "",
    director: row.director || "",
    rating: row.rating ?? null,
    coverUrl: isPlaceholderImageUrl(row.cover_url) ? "" : row.cover_url || "",
    fanartUrl: isPlaceholderImageUrl(row.fanart_url) ? "" : row.fanart_url || "",
    sampleImages: safeJsonArray(row.sample_images_json).filter((url) => !isPlaceholderImageUrl(url)),
    actors: actors.map((name) => ({ name })),
    tags: safeJsonArray(row.tags_json).map(String),
    localPosterUrl: row.poster_path ? `/api/poster/${row.id}` : null,
    enrichment: raw && typeof raw === "object" ? raw.enrichment || null : null,
    codes,
  };
}

export class Store {
  constructor(dbPath) {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    this.dbPath = dbPath;
    this.db = new DatabaseSync(dbPath);
    this.db.exec(SCHEMA);
    const columns = this.db.prepare("PRAGMA table_info(files)").all().map((column) => column.name);
    if (!columns.includes("custom_cover_path")) {
      this.db.exec("ALTER TABLE files ADD COLUMN custom_cover_path TEXT");
    }
    if (!columns.includes("duration_seconds")) {
      this.db.exec("ALTER TABLE files ADD COLUMN duration_seconds INTEGER");
    }
    this.normalizeSalesSuffixedCodes();
  }

  /**
   * 一次性清理历史数据：旧版本把销售介质后缀一起写进了番号（ko_shop 的 KKE0022_DVD、
   * Men's Rush 商品 ID 的 ACM-022_DL）。番号本体只保留 KKE0022 / ACM-022。
   */
  normalizeSalesSuffixedCodes() {
    let changed = 0;
    const works = this.db.prepare("SELECT id, code FROM works WHERE instr(code, '_') > 0").all();
    const updateWork = this.db.prepare("UPDATE works SET code = ? WHERE id = ?");
    for (const row of works) {
      const next = stripSalesSuffix(String(row.code || "")).toUpperCase();
      if (next && next !== row.code) {
        updateWork.run(next, row.id);
        changed += 1;
      }
    }
    const files = this.db
      .prepare("SELECT id, candidates_json FROM files WHERE candidates_json IS NOT NULL AND (instr(candidates_json, '_DL') > 0 OR instr(candidates_json, '_DVD') > 0 OR instr(candidates_json, '_BD') > 0 OR instr(candidates_json, '_WEB') > 0)")
      .all();
    const updateFile = this.db.prepare("UPDATE files SET candidates_json = ? WHERE id = ?");
    for (const row of files) {
      let list;
      try {
        list = JSON.parse(row.candidates_json);
      } catch {
        continue;
      }
      if (!Array.isArray(list)) continue;
      let touched = false;
      for (const candidate of list) {
        if (!candidate || typeof candidate !== "object") continue;
        const before = String(candidate.code || "");
        const next = stripSalesSuffix(before).toUpperCase();
        if (next !== before) {
          candidate.code = next;
          touched = true;
        }
      }
      if (touched) {
        updateFile.run(JSON.stringify(list), row.id);
        changed += 1;
      }
    }
    return changed;
  }

  close() {
    try {
      this.db.close();
    } catch {
      // already closed
    }
  }

  transaction(fn) {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const result = fn();
      this.db.exec("COMMIT");
      return result;
    } catch (error) {
      try {
        this.db.exec("ROLLBACK");
      } catch {
        // ignore rollback errors
      }
      throw error;
    }
  }

  getSetting(key, fallback = null) {
    const row = this.db.prepare("SELECT value FROM settings WHERE key = ?").get(key);
    if (!row) return fallback;
    try {
      return JSON.parse(row.value);
    } catch {
      return fallback;
    }
  }

  setSetting(key, value) {
    this.db
      .prepare(
        "INSERT INTO settings(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
      )
      .run(key, JSON.stringify(value));
  }

  addOperation(type, message, fileId = null, detail = null) {
    const info = this.db
      .prepare(
        "INSERT INTO operations(type, message, file_id, detail_json, created_at) VALUES (?, ?, ?, ?, ?)",
      )
      .run(type, message, fileId, detail ? JSON.stringify(detail) : null, nowIso());
    return Number(info.lastInsertRowid);
  }

  listOperations(limit = 20) {
    const rows = this.db
      .prepare("SELECT * FROM operations ORDER BY id DESC LIMIT ?")
      .all(Math.max(1, Math.min(200, Number(limit) || 20)));
    return rows.map((row) => ({
      id: row.id,
      type: row.type,
      message: row.message,
      fileId: row.file_id,
      detail: row.detail_json ? JSON.parse(row.detail_json) : null,
      createdAt: row.created_at,
    }));
  }

  upsertWork(work, sourceName = "") {
    const now = nowIso();
    const actors = (work.actors || [])
      .map((actor) => (typeof actor === "string" ? actor : actor?.name))
      .map((name) => String(name || "").trim())
      .filter(Boolean)
      .map((name) => ({ name }));
    const tags = [...new Set((work.tags || []).map(String).map((s) => s.trim()).filter(Boolean))];
    const values = {
      source: String(work.source || ""),
      source_name: sourceName || work.sourceName || work.source || "",
      external_id: String(work.externalId || work.sourceUrl || work.code || work.title),
      source_url: work.sourceUrl || "",
        code: stripSalesSuffix(String(work.code || "")).toUpperCase(),
      title: String(work.title || "").trim(),
      original_title: String(work.originalTitle || work.title || "").trim(),
      plot: String(work.plot || "").trim(),
      release_date: work.releaseDate || null,
      runtime: Number.isFinite(Number(work.runtime)) && work.runtime !== null ? Number(work.runtime) : null,
      studio: String(work.studio || "").trim(),
      label: String(work.label || "").trim(),
      series: String(work.series || "").trim(),
      director: String(work.director || "").trim(),
      rating: Number.isFinite(Number(work.rating)) && work.rating !== null && work.rating !== "" ? Number(work.rating) : null,
      cover_url: work.coverUrl || "",
      fanart_url: work.fanartUrl || "",
      sample_images_json: JSON.stringify(Array.isArray(work.sampleImages) ? work.sampleImages : []),
      actors_json: JSON.stringify(actors),
      tags_json: JSON.stringify(tags),
      raw_json: JSON.stringify(work.raw || {}),
    };
    this.db
      .prepare(
        `INSERT INTO works (
          source, source_name, external_id, source_url, code, title, original_title, plot,
          release_date, runtime, studio, label, series, director, rating, cover_url,
          fanart_url, sample_images_json, actors_json, tags_json, raw_json, created_at, updated_at
        ) VALUES (
          :source, :source_name, :external_id, :source_url, :code, :title, :original_title, :plot,
          :release_date, :runtime, :studio, :label, :series, :director, :rating, :cover_url,
          :fanart_url, :sample_images_json, :actors_json, :tags_json, :raw_json, :created_at, :updated_at
        )
        ON CONFLICT(source, external_id) DO UPDATE SET
          source_name = excluded.source_name,
          source_url = excluded.source_url,
          code = excluded.code,
          title = excluded.title,
          original_title = excluded.original_title,
          plot = excluded.plot,
          release_date = excluded.release_date,
          runtime = excluded.runtime,
          studio = excluded.studio,
          label = excluded.label,
          series = excluded.series,
          director = excluded.director,
          rating = excluded.rating,
          cover_url = excluded.cover_url,
          fanart_url = excluded.fanart_url,
          sample_images_json = excluded.sample_images_json,
          actors_json = excluded.actors_json,
          tags_json = excluded.tags_json,
          raw_json = excluded.raw_json,
          updated_at = excluded.updated_at`,
      )
      .run({ ...values, created_at: now, updated_at: now });
    const row = this.db
      .prepare("SELECT * FROM works WHERE source = ? AND external_id = ?")
      .get(values.source, values.external_id);
    return row?.id;
  }

  getWork(id) {
    return workRowToPublic(this.db.prepare("SELECT * FROM works WHERE id = ?").get(id));
  }

  listWorks(q = "", limit = 50, offset = 0) {
    const search = `%${String(q || "").trim()}%`;
    const params = q ? [search, search, search, search] : [];
    const linked = "EXISTS (SELECT 1 FROM files f WHERE f.matched_work_id = works.id)";
    const total = this.db
      .prepare(
        q
          ? `SELECT COUNT(*) AS n FROM works WHERE ${linked} AND (title LIKE ? OR original_title LIKE ? OR code LIKE ? OR actors_json LIKE ?)`
          : `SELECT COUNT(*) AS n FROM works WHERE ${linked}`,
      )
      .get(...params).n;
    const rows = q
      ? this.db
          .prepare(
            `SELECT * FROM works
             WHERE ${linked} AND (title LIKE ? OR original_title LIKE ? OR code LIKE ? OR actors_json LIKE ?)
             ORDER BY updated_at DESC, id DESC LIMIT ? OFFSET ?`,
          )
          .all(...params, limit, offset)
      : this.db
          .prepare(`SELECT * FROM works WHERE ${linked} ORDER BY updated_at DESC, id DESC LIMIT ? OFFSET ?`)
          .all(limit, offset);
    return { total, rows };
  }
}

export { actorNames, safeJsonArray };
