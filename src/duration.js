import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";

const MAX_MOOV_BYTES = 8 * 1024 * 1024;
const MKV_SCAN_BYTES = 4 * 1024 * 1024;

async function readAt(handle, position, length) {
  const buffer = Buffer.alloc(length);
  const { bytesRead } = await handle.read(buffer, 0, length, position);
  return buffer.subarray(0, bytesRead);
}

function readBoxHeader(buffer, offset) {
  if (offset + 8 > buffer.length) return null;
  let size = buffer.readUInt32BE(offset);
  let headerSize = 8;
  if (size === 1) {
    if (offset + 16 > buffer.length) return null;
    size = Number(buffer.readBigUInt64BE(offset + 8));
    headerSize = 16;
  } else if (size === 0) {
    size = buffer.length - offset;
  }
  if (size < headerSize || offset + size > buffer.length) return null;
  return { type: buffer.toString("ascii", offset + 4, offset + 8), size, headerSize };
}

async function probeMp4(handle, fileSize) {
  let offset = 0;
  let moov = null;
  while (offset + 8 <= fileSize) {
    const head = await readAt(handle, offset, 16);
    if (head.length < 8) break;
    let size = head.readUInt32BE(0);
    let headerSize = 8;
    if (size === 1) {
      if (head.length < 16) break;
      size = Number(head.readBigUInt64BE(8));
      headerSize = 16;
    } else if (size === 0) {
      size = fileSize - offset;
    }
    if (size < headerSize) break;
    const type = head.toString("ascii", 4, 8);
    if (type === "moov") {
      moov = { offset: offset + headerSize, size: Math.min(size - headerSize, MAX_MOOV_BYTES) };
      break;
    }
    offset += size;
  }
  if (!moov || moov.size <= 0) return null;
  const block = await readAt(handle, moov.offset, moov.size);
  let cursor = 0;
  while (cursor + 8 <= block.length) {
    const header = readBoxHeader(block, cursor);
    if (!header || header.type !== "mvhd") {
      if (!header) break;
      cursor += header.size;
      continue;
    }
    const payload = block.subarray(cursor + header.headerSize);
    if (payload.length < 20) return null;
    const version = payload[0];
    let timescale = 0;
    let duration = 0;
    if (version === 0) {
      timescale = payload.readUInt32BE(12);
      duration = payload.readUInt32BE(16);
    } else if (version === 1) {
      if (payload.length < 32) return null;
      timescale = payload.readUInt32BE(20);
      duration = Number(payload.readBigUInt64BE(24));
    }
    if (timescale > 0 && duration > 0) return duration / timescale;
    return null;
  }
  return null;
}

function readVint(buffer, offset, keepMarker = false) {
  if (offset >= buffer.length) return null;
  const first = buffer[offset];
  let length = 0;
  for (let bit = 7; bit >= 0; bit -= 1) {
    if (first & (1 << bit)) {
      length = 8 - bit;
      break;
    }
  }
  if (!length || offset + length > buffer.length) return null;
  let value = keepMarker ? first : first & ((1 << (8 - length)) - 1);
  for (let i = 1; i < length; i += 1) value = value * 256 + buffer[offset + i];
  return { value, length };
}

function probeMkvBuffer(buffer) {
  const infoId = Buffer.from([0x15, 0x49, 0xa9, 0x66]);
  const infoAt = buffer.indexOf(infoId);
  if (infoAt < 0) return null;
  const infoSize = readVint(buffer, infoAt + 4);
  if (!infoSize) return null;
  const start = infoAt + 4 + infoSize.length;
  const end = Math.min(buffer.length, start + infoSize.value);
  let cursor = start;
  let timecodeScale = 1_000_000;
  let duration = null;
  while (cursor + 2 <= end) {
    const idSize = readVint(buffer, cursor, true);
    if (!idSize) break;
    cursor += idSize.length;
    const size = readVint(buffer, cursor);
    if (!size) break;
    cursor += size.length;
    const valueEnd = Math.min(end, cursor + size.value);
    if (idSize.value === 0x2ad7b1 && size.value <= 8) {
      let scale = 0;
      for (let i = cursor; i < valueEnd; i += 1) scale = scale * 256 + buffer[i];
      if (scale > 0) timecodeScale = scale;
    } else if (idSize.value === 0x4489 && (size.value === 4 || size.value === 8)) {
      duration = size.value === 4 ? buffer.readFloatBE(cursor) : buffer.readDoubleBE(cursor);
    }
    cursor = valueEnd;
  }
  return duration && duration > 0 ? (duration * timecodeScale) / 1e9 : null;
}

async function probeMkv(handle, fileSize) {
  const length = Math.min(fileSize, MKV_SCAN_BYTES);
  const buffer = await readAt(handle, 0, length);
  return probeMkvBuffer(buffer);
}

async function probeAvi(handle, fileSize) {
  const buffer = await readAt(handle, 0, Math.min(fileSize, 4096));
  const at = buffer.indexOf(Buffer.from("avih"));
  if (at < 0 || at + 8 + 20 > buffer.length) return null;
  const payload = at + 8;
  const microSecPerFrame = buffer.readUInt32LE(payload);
  const totalFrames = buffer.readUInt32LE(payload + 16);
  if (!microSecPerFrame || !totalFrames) return null;
  const seconds = (microSecPerFrame * totalFrames) / 1e6;
  return seconds > 0 ? seconds : null;
}

/**
 * 读取本地视频的容器时长（只读取文件头/索引，不读取完整影片）。
 * 无法识别的格式返回 null；调用方可以回退到来源元数据的分钟数。
 */
export async function probeDurationSeconds(filePath) {
  if (!filePath || !fs.existsSync(filePath)) return null;
  const ext = path.extname(filePath).toLowerCase();
  let handle;
  try {
    handle = await fsp.open(filePath, "r");
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size <= 0) return null;
    if ([".mp4", ".m4v", ".mov", ".3gp", ".3g2"].includes(ext)) {
      return await probeMp4(handle, stat.size);
    }
    if ([".mkv", ".webm"].includes(ext)) return await probeMkv(handle, stat.size);
    if (ext === ".avi") return await probeAvi(handle, stat.size);
    return null;
  } catch {
    return null;
  } finally {
    try {
      await handle?.close();
    } catch {
      // ignore
    }
  }
}
