import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { AppError } from "./errors.js";

function rootsForPlatform(platform = process.platform) {
  if (platform === "win32") {
    const roots = [];
    for (let code = 65; code <= 90; code += 1) {
      const root = `${String.fromCharCode(code)}:\\`;
      try {
        if (fs.existsSync(root)) roots.push({ name: root, path: root });
      } catch {}
    }
    return roots;
  }
  return [{ name: "/", path: "/" }];
}

export async function listDirectories(inputPath = "", { platform = process.platform } = {}) {
  const requested = String(inputPath ?? "").trim() || os.homedir();
  const resolved = path.resolve(requested);
  let stat;
  try {
    stat = await fsp.stat(resolved);
  } catch (error) {
    throw new AppError(404, "DIRECTORY_NOT_FOUND", `目录不存在或无法访问：${resolved}`);
  }
  if (!stat.isDirectory()) throw new AppError(400, "NOT_A_DIRECTORY", `不是目录：${resolved}`);

  let entries;
  try {
    entries = await fsp.readdir(resolved, { withFileTypes: true });
  } catch (error) {
    throw new AppError(403, "DIRECTORY_READ_FAILED", `无法读取目录：${resolved}`);
  }

  const directories = entries
    .filter((entry) => entry.isDirectory())
    .map((entry) => ({ name: entry.name, path: path.join(resolved, entry.name) }))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" }));

  const parent = path.dirname(resolved);
  return {
    path: resolved,
    parent: parent === resolved ? null : parent,
    roots: rootsForPlatform(platform),
    directories,
    separator: path.sep,
  };
}
