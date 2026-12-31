#!/usr/bin/env node
/**
 * Syncs the active Cloudflare quick tunnel URL from `docker logs staffsync-tunnel`
 * (or --url <url>) into Supabase `tunnel_config` (id = 1).
 *
 * Usage:
 *   node scripts/syncTunnelToSupabase.js            # one-shot sync from docker logs
 *   node scripts/syncTunnelToSupabase.js --watch    # watch & auto-sync whenever URL changes
 *   node scripts/syncTunnelToSupabase.js --url https://xxx.trycloudflare.com
 */
require('dotenv').config();
const fs = require('fs');
const http = require('http');
const { execSync } = require('child_process');
const { createClient } = require('@supabase/supabase-js');

const CONTAINER_NAME = process.env.TUNNEL_CONTAINER || 'staffsync-tunnel';
const DOCKER_SOCK = '/var/run/docker.sock';
const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!SUPABASE_URL || !SUPABASE_KEY) {
  console.error('Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in .env');
  process.exit(1);
}

const supabase = createClient(SUPABASE_URL, SUPABASE_KEY);

function fetchLogsViaSocket(container) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        socketPath: DOCKER_SOCK,
        path: `/containers/${encodeURIComponent(container)}/logs?stdout=1&stderr=1&tail=150`,
        method: 'GET',
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
      }
    );
    req.on('error', reject);
    req.setTimeout(5000, () => req.destroy(new Error('Docker socket timeout')));
    req.end();
  });
}

async function getUrlFromDockerLogs() {
  let logs = '';
  if (fs.existsSync(DOCKER_SOCK)) {
    logs = await fetchLogsViaSocket(CONTAINER_NAME);
  } else {
    logs = execSync(`docker logs ${CONTAINER_NAME} --tail 100 2>&1`, {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  }
  const matches = logs.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/gi);
  if (!matches || matches.length === 0) return null;
  return matches[matches.length - 1].replace(/\/+$/, '');
}

let lastSynced = null;

async function syncOnce(explicitUrl) {
  const url = explicitUrl || (await getUrlFromDockerLogs());
  if (!url) {
    console.log(`[tunnel-sync] No trycloudflare URL found in ${CONTAINER_NAME} logs yet.`);
    return false;
  }
  if (url === lastSynced) return true;

  const { error } = await supabase
    .from('tunnel_config')
    .upsert(
      { id: 1, base_url: url, updated_at: new Date().toISOString() },
      { onConflict: 'id' }
    );

  if (error) {
    console.error('[tunnel-sync] Supabase upsert failed:', error.message);
    return false;
  }

  lastSynced = url;
  console.log(`[tunnel-sync] Updated Supabase tunnel_config (id=1) -> ${url}`);
  return true;
}

async function main() {
  const args = process.argv.slice(2);
  const urlIdx = args.indexOf('--url');
  const explicitUrl = urlIdx !== -1 ? args[urlIdx + 1] : null;
  const watchMode = args.includes('--watch');

  await syncOnce(explicitUrl);

  if (watchMode) {
    console.log(`[tunnel-sync] Watching ${CONTAINER_NAME} every 15s for URL changes...`);
    setInterval(() => {
      syncOnce(null).catch((err) => console.error('[tunnel-sync] Poll error:', err.message));
    }, 15000);
  }
}

main().catch((err) => {
  console.error('[tunnel-sync] Fatal error:', err.message);
  process.exit(1);
});
