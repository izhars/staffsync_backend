// config/db.js
const mongoose = require('mongoose');

const connectDB = async () => {
  const provider = (process.env.DB_PROVIDER || 'mongodb').toLowerCase();

  if (provider === 'supabase') {
    const { getSupabaseClient, ensureStorageBucket, SUPABASE_BUCKET } = require('./supabase');
    const { patchMongooseForSupabase } = require('../lib/supabaseDb');
    patchMongooseForSupabase();
    try {
      const client = getSupabaseClient();
      await ensureStorageBucket(SUPABASE_BUCKET);
      const { error } = await client.storage.listBuckets();
      if (error) throw error;
      console.log('Supabase PostgreSQL & Storage adapter initialized');
      return { provider: 'supabase' };
    } catch (error) {
      console.error(`Supabase connection error: ${error.message}`);
      process.exit(1);
    }
  }

  const uri = process.env.MONGODB_URI;
  if (!uri) {
    console.error('MONGODB_URI is not defined!');
    process.exit(1);
  }

  try {
    const conn = await mongoose.connect(uri);
    console.log(`MongoDB Connected: ${conn.connection.host}`);
    return conn;
  } catch (error) {
    console.error(`Error: ${error.message}`);
    process.exit(1);
  }
};

module.exports = connectDB;
