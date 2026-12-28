// 手机网页。node scripts/export.js 只在本机生成到 dist/mobile；加 --upload 立即发布一次。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { upload, writeSite } from '../src/upload.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(ROOT, 'dist', 'mobile');
const state = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'state.json'), 'utf8'));
console.log(`${writeSite(ROOT, state, out).free.length} 个空位 → ${out}`);
if (process.argv.includes('--upload')) console.log(await upload(ROOT, state) ? '已发布' : '没有 data/publish.json，未发布');
