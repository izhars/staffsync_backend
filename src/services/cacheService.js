// src/services/cacheService.js
const { getRedisClient, isRedisAvailable } = require('../config/redis');

// In-memory fallback cache: Map<key, { value: any, expiresAt: number }>
const memoryCache = new Map();

// Periodic cleanup of expired items from in-memory cache every 2 minutes
setInterval(() => {
  const now = Date.now();
  for (const [key, item] of memoryCache.entries()) {
    if (item.expiresAt && item.expiresAt <= now) {
      memoryCache.delete(key);
    }
  }
}, 2 * 60 * 1000).unref();

const cacheService = {
  /**
   * Get parsed value by key from Redis or in-memory fallback
   * @param {string} key
   * @returns {Promise<any|null>}
   */
  async get(key) {
    if (!key) return null;

    if (isRedisAvailable()) {
      try {
        const client = getRedisClient();
        const raw = await client.get(key);
        if (raw) {
          return JSON.parse(raw);
        }
        return null;
      } catch (err) {
        // Fall back to memory on Redis error
      }
    }

    const item = memoryCache.get(key);
    if (!item) return null;
    if (item.expiresAt && item.expiresAt <= Date.now()) {
      memoryCache.delete(key);
      return null;
    }
    return item.value;
  },

  /**
   * Set key with value and TTL in seconds
   * @param {string} key
   * @param {any} value
   * @param {number} ttlSeconds - Default 300s (5 minutes)
   */
  async set(key, value, ttlSeconds = 300) {
    if (!key || value === undefined) return;

    if (isRedisAvailable()) {
      try {
        const client = getRedisClient();
        await client.setex(key, ttlSeconds, JSON.stringify(value));
        return;
      } catch (err) {
        // Fall back to memory on Redis error
      }
    }

    memoryCache.set(key, {
      value,
      expiresAt: Date.now() + ttlSeconds * 1000,
    });
  },

  /**
   * Delete key from cache
   * @param {string} key
   */
  async del(key) {
    if (!key) return;

    if (isRedisAvailable()) {
      try {
        const client = getRedisClient();
        await client.del(key);
      } catch (err) {}
    }

    memoryCache.delete(key);
  },

  /**
   * Delete keys matching a pattern prefix
   * @param {string} prefix
   */
  async delPrefix(prefix) {
    if (!prefix) return;

    if (isRedisAvailable()) {
      try {
        const client = getRedisClient();
        const keys = await client.keys(`${prefix}*`);
        if (keys.length > 0) {
          await client.del(...keys);
        }
      } catch (err) {}
    }

    for (const key of memoryCache.keys()) {
      if (key.startsWith(prefix)) {
        memoryCache.delete(key);
      }
    }
  },

  // ── Specialized Helpers ─────────────────────────────────────

  /**
   * Get cached organization plan and features
   */
  async getOrganizationPlan(orgId) {
    if (!orgId) return null;
    return this.get(`org:plan:${String(orgId)}`);
  },

  /**
   * Set cached organization plan
   */
  async setOrganizationPlan(orgId, planData, ttlSeconds = 600) {
    if (!orgId) return;
    return this.set(`org:plan:${String(orgId)}`, planData, ttlSeconds);
  },

  /**
   * Invalidate cached organization plan
   */
  async invalidateOrganizationPlan(orgId) {
    if (!orgId) return;
    return this.del(`org:plan:${String(orgId)}`);
  },
};

module.exports = cacheService;
