// 生成手机网页到 dist/mobile（只在本机生成，不上传）。用法：node scripts/export.js
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { publicData } from '../src/publish.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(ROOT, 'dist', 'mobile');
const data = publicData(JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'state.json'), 'utf8')));
fs.cpSync(path.join(ROOT, 'mobile'), out, { recursive: true });
fs.writeFileSync(path.join(out, 'slots.json'), JSON.stringify(data));
console.log(`${data.free.length} 个空位 → ${out}`);
