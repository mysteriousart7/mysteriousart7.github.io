'use strict';

const { createClient } = require('@supabase/supabase-js');
const { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } = process.env;
const db = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
});

async function check() {
  if (process.argv.includes('--todos')) {
    const { data, error } = await db.from('todos').select('title').limit(1);
    if (error || data?.[0]?.title !== '连接测试') throw Error(error?.code || '未读到连接测试记录');
    console.log('已通过网站的 Supabase 公开客户端读取「连接测试」。');
    return;
  }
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
