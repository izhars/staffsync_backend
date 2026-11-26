// src/config/redis.js
const Redis = require('ioredis');

let client = null;
let isConnected = false;
let hasLoggedOffline = false;

const getRedisConfig = () => {
  if (process.env.REDIS_URL) {
    return process.env.REDIS_URL;
  }
  return {
    host: process.env.REDIS_HOST || '127.0.0.1',
    port: parseInt(process.env.REDIS_PORT, 10) || 6379,
    password: process.env.REDIS_PASSWORD || undefined,
    maxRetriesPerRequest: 1,
    retryStrategy(times) {
      // Retry up to 3 times on initial boot, then stop polling indefinitely
      if (times > 3) {
        if (!hasLoggedOffline) {
          console.log('ℹ️  Redis offline or not configured. Seamlessly running in high-performance in-memory fallback mode.');
          hasLoggedOffline = true;
        }
        return null;
      }
      return Math.min(times * 300, 2000);
    },
    lazyConnect: true,
  };
};

const createRedisClient = (overrides = {}) => {
  const config = getRedisConfig();
  if (typeof config === 'string') {
    return new Redis(config, {
      maxRetriesPerRequest: 1,
      lazyConnect: true,
      ...overrides,
    });
  }
  return new Redis({
    ...config,
    ...overrides,
  });
};

const initRedis = async () => {
  if (client) return client;

  try {
    client = createRedisClient();

    client.on('connect', () => {
      isConnected = true;
      console.log('✅ Redis connected successfully');
    });

    client.on('ready', () => {
      isConnected = true;
    });

    client.on('error', (err) => {
      isConnected = false;
      // Silence repetitive connection refused errors when redis is not running
      if (!hasLoggedOffline && (err.code === 'ECONNREFUSED' || err.message?.includes('ECONNREFUSED'))) {
        console.log('ℹ️  Redis not detected on configured port. Using in-memory caching and fallback queues.');
        hasLoggedOffline = true;
      }
    });

    client.on('close', () => {
      isConnected = false;
    });

    // Attempt initial connection
    await client.connect().catch(() => {});
  } catch (err) {
    isConnected = false;
  }

  return client;
};

const getRedisClient = () => client;

const isRedisAvailable = () => isConnected;

module.exports = {
  initRedis,
  getRedisClient,
  createRedisClient,
  isRedisAvailable,
  getRedisConfig,
};
