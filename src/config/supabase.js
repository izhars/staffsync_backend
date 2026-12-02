// src/config/supabase.js
const { createClient } = require('@supabase/supabase-js');

const supabaseUrl =
  process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
const supabaseKey =
  process.env.SUPABASE_SERVICE_ROLE_KEY ||
  process.env.SUPABASE_SECRET_KEY ||
  process.env.SUPABASE_ANON_KEY ||
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

const SUPABASE_BUCKET = process.env.SUPABASE_STORAGE_BUCKET || 'staffsync-media';

let supabase = null;

if (supabaseUrl && supabaseKey) {
  supabase = createClient(supabaseUrl, supabaseKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });
} else {
  console.warn('⚠️  [SUPABASE] SUPABASE_URL or key not configured');
}

const getSupabaseClient = () => {
  if (!supabase) {
    throw new Error('Supabase client is not initialized. Check SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in .env');
  }
  return supabase;
};

const ensureStorageBucket = async (bucketName = SUPABASE_BUCKET) => {
  const client = getSupabaseClient();
  const { data: existing } = await client.storage.getBucket(bucketName);
  if (existing) return existing;
  const { data, error } = await client.storage.createBucket(bucketName, {
    public: true,
    fileSizeLimit: 52428800,
  });
  if (error && !String(error.message).toLowerCase().includes('already exists')) {
    throw error;
  }
  return data;
};

module.exports = {
  supabase,
  getSupabaseClient,
  ensureStorageBucket,
  SUPABASE_BUCKET,
  supabaseUrl,
};
