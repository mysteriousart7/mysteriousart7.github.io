'use strict';

const { createClient } = require('@supabase/supabase-js');
const { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } = process.env;
const db = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
});

async function check() {
  const { data, error } = await db.functions.invoke('studio/public', { method: 'GET' });
  if (error || !Array.isArray(data?.artists) || !Array.isArray(data?.works)) {
    throw Error('未能读取公开作品，请检查 studio 函数是否已发布。');
  }
  console.log('公开纹身师 ' + data.artists.length + ' 位，作品 ' + data.works.length + ' 件。');
}
check().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
