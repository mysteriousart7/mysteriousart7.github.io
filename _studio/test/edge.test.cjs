'use strict';
const { buildSync } = require('esbuild');
const { runInThisContext } = require('node:vm');
const { join } = require('node:path');

// Reuse the Edge Function's pure Deno unit tests without a local Deno installation.
const { outputFiles } = buildSync({
  entryPoints: [join(__dirname, '../../supabase/functions/studio/model_test.ts')],
  write: false, platform: 'node', bundle: true, format: 'iife'
});
runInThisContext('(Deno) => {\n' + outputFiles[0].text + '\n}')({ test: require('node:test') });
