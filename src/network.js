import net from "node:net";
import os from "node:os";

export function isLoopbackHostname(hostname) {
  const host = String(hostname || "").toLowerCase();
  return host === "127.0.0.1" || host === "localhost" || host === "::1" || host === "[::1]";
}

/**
 * 局域网访问时允许的 Host：
 * - 回环地址；
 * - 任意 IP 字面量（域名无法通过 DNS rebinding 变成 IP 字面量）；
 * - 本机主机名、mDNS（.local）或常见内网域名后缀；
 * - 单段主机名（如 http://mypc:8765）。
 * 其它带点的公网域名一律拒绝，降低 DNS rebinding 风险。
 */
export function isAllowedLanHostname(hostname) {
  const raw = String(hostname || "").toLowerCase();
  const host = raw.startsWith("[") && raw.endsWith("]") ? raw.slice(1, -1) : raw;
  if (!host) return false;
  if (isLoopbackHostname(host)) return true;
  if (net.isIP(host) !== 0) return true;
  const localName = os.hostname().toLowerCase();
  if (localName && (host === localName || host === `${localName}.local`)) return true;
  if (host.endsWith(".local") || host.endsWith(".lan") || host.endsWith(".home.arpa")) return true;
  return !host.includes(".");
}

/** 当前主机可供局域网访问的 IPv4 地址列表（排除回环与链路本地）。 */
export function listLanAddresses() {
  const addresses = [];
  for (const entries of Object.values(os.networkInterfaces())) {
    for (const info of entries || []) {
      if (!info || info.family !== "IPv4" || info.internal) continue;
      if (String(info.address).startsWith("169.254.")) continue;
      addresses.push(info.address);
    }
  }
  return [...new Set(addresses)];
}
