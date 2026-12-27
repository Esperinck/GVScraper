/**
 * 来源站的“暂无封面/默认图”识别。
 * 这类 URL 不是作品真实封面，绝不能保存为 coverUrl 或下载成海报。
 */
const PLACEHOLDER_RE =
  /(?:^|[\/_-])(?:no[-_]?image|noimage|no[-_]?photo|nophoto|placeholder|dummy|coming[-_]?soon|now[-_]?printing|missing[-_]?image|default[-_]?image|blank|spacer|loading)(?:\.[a-z0-9]{2,5})?(?:[?#]|$)/i;

export function isPlaceholderImageUrl(url) {
  const value = String(url || "").trim();
  if (!value) return false;
  try {
    const parsed = new URL(value, "https://example.invalid/");
    return PLACEHOLDER_RE.test(parsed.pathname) || PLACEHOLDER_RE.test(parsed.href);
  } catch {
    return PLACEHOLDER_RE.test(value);
  }
}

/** 识别常见位图真实字节；有些 CDN 会把 JPEG/WebP 标成 binary/octet-stream。 */
export function sniffImageMime(buffer) {
  if (!buffer || !buffer.length) return "";
  const bytes = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return "image/png";
  }
  if (bytes.length >= 6) {
    const head = bytes.subarray(0, 6).toString("ascii");
    if (head === "GIF87a" || head === "GIF89a") return "image/gif";
  }
  if (
    bytes.length >= 12 &&
    bytes.subarray(0, 4).toString("ascii") === "RIFF" &&
    bytes.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return "image/webp";
  }
  if (bytes.length >= 12 && bytes.subarray(4, 8).toString("ascii") === "ftyp") {
    const brand = bytes.subarray(8, 12).toString("ascii");
    if (brand === "avif" || brand === "avis") return "image/avif";
  }
  return "";
}

/**
 * 优先采用可信的 image/* 响应，其次按字节识别；
 * 仅接受浏览器可直接显示的位图，SVG 仍由调用方拒绝。
 */
export function normalizeImageContentType(contentType, buffer) {
  const type = String(contentType || "").split(";")[0].trim().toLowerCase();
  if (type.startsWith("image/")) return type;
  return sniffImageMime(buffer) || type;
}

export function sanitizeWorkImages(work) {
  if (!work || typeof work !== "object") return work;
  const coverUrl = isPlaceholderImageUrl(work.coverUrl) ? "" : work.coverUrl || "";
  const fanartUrl = isPlaceholderImageUrl(work.fanartUrl) ? "" : work.fanartUrl || "";
  const sampleImages = (Array.isArray(work.sampleImages) ? work.sampleImages : []).filter((url) => url && !isPlaceholderImageUrl(url));
  const changed =
    coverUrl !== (work.coverUrl || "") ||
    fanartUrl !== (work.fanartUrl || "") ||
    sampleImages.length !== (Array.isArray(work.sampleImages) ? work.sampleImages.length : 0);
  if (!changed) return work;
  return { ...work, coverUrl, fanartUrl, sampleImages };
}
