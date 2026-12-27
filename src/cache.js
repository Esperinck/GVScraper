/**
 * 带 TTL 与容量上限的 Map，保持 instanceof Map 兼容 provider 的缓存接口。
 * 用于跨搜索复用 provider 的搜索结果/详情，避免上下部或重复文件反复请求。
 */
export class TtlMap extends Map {
  constructor({ ttlMs = 10 * 60 * 1000, maxSize = 500 } = {}) {
    super();
    this.ttlMs = ttlMs;
    this.maxSize = maxSize;
    this.expires = new Map();
  }

  _purgeExpired() {
    const now = Date.now();
    for (const [key, expiresAt] of this.expires) {
      if (expiresAt <= now) {
        this.expires.delete(key);
        super.delete(key);
      }
    }
  }

  _isExpired(key) {
    const expiresAt = this.expires.get(key);
    if (expiresAt === undefined) return true;
    if (expiresAt > Date.now()) return false;
    this.expires.delete(key);
    super.delete(key);
    return true;
  }

  get(key) {
    if (this._isExpired(key)) return undefined;
    return super.get(key);
  }

  has(key) {
    if (this._isExpired(key)) return false;
    return super.has(key);
  }

  set(key, value) {
    this._purgeExpired();
    if (!super.has(key) && super.size >= this.maxSize) {
      const oldest = super.keys().next().value;
      if (oldest !== undefined) {
        this.expires.delete(oldest);
        super.delete(oldest);
      }
    }
    super.set(key, value);
    this.expires.set(key, Date.now() + this.ttlMs);
    return this;
  }

  delete(key) {
    this.expires.delete(key);
    return super.delete(key);
  }

  clear() {
    this.expires.clear();
    return super.clear();
  }
}
