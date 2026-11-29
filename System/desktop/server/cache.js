// Cache em memória com TTL. Substitui o CacheService do Apps Script.
// Single-process, single-user — Map é suficiente.

const TTL_DEFAULT = 6 * 60 * 60 * 1000; // 6h

class Cache {
  constructor(ttlMs) {
    this.ttl = ttlMs || TTL_DEFAULT;
    this.store = new Map(); // key -> { value, expiresAt }
  }

  get(key) {
    const entry = this.store.get(key);
    if (!entry) return null;
    if (Date.now() > entry.expiresAt) {
      this.store.delete(key);
      return null;
    }
    return entry.value;
  }

  set(key, value, ttlMs) {
    const ttl = ttlMs ?? this.ttl;
    this.store.set(key, { value, expiresAt: Date.now() + ttl });
  }

  invalidate(prefix) {
    if (!prefix) { this.store.clear(); return; }
    for (const key of this.store.keys()) {
      if (key.startsWith(prefix)) this.store.delete(key);
    }
  }

  stats() {
    return { entries: this.store.size, ttl: this.ttl };
  }
}

module.exports = { Cache };
