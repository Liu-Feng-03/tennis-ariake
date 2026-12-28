// 把手机网页和空位数据发布到 GitHub Pages。只有存在 data/publish.json 时才会运行，别人安装的版本不会上传。
// data/publish.json：{ "repo": "用户名/仓库", "gh": "gh 的完整路径", "name": "提交者", "email": "GitHub 隐藏邮箱" }
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { publicData } from './publish.js';

const run = promisify(execFile);

/** 写出要公开的全部文件：mobile/ 和 slots.json，没有别的 */
export function writeSite(root, state, out) {
  const data = publicData(state);
  fs.cpSync(path.join(root, 'mobile'), out, { recursive: true, filter: (f) => path.basename(f) !== '.DS_Store' });
  fs.writeFileSync(path.join(out, 'slots.json'), JSON.stringify(data));
  fs.writeFileSync(path.join(out, '.nojekyll'), '');
  return data;
}

export async function upload(root, state, { remote } = {}) {
  const file = path.join(root, 'data', 'publish.json');
  if (!fs.existsSync(file)) return false;
  const { repo, gh, name, email } = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo) || !/^\/[\w./-]+$/.test(gh) || !name || !/@users\.noreply\.github\.com$/.test(email)) throw new Error('data/publish.json 内容无效');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ariake-site-'));
  const git = (...args) => run('/usr/bin/git', ['-C', dir, '-c', `user.name=${name}`, '-c', `user.email=${email}`, '-c', 'commit.gpgsign=false',
    '-c', 'credential.helper=', '-c', `credential.helper=!${gh} auth git-credential`, ...args],
  { timeout: 60_000, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } });
  try {
    writeSite(root, state, dir);
    await git('init', '-q', '-b', 'gh-pages');
    await git('add', '-A');
    await git('commit', '-q', '-m', '更新空位');
    // gh-pages 只放这个网页，每次用一个新提交整体替换，不积累历史
    await git('push', '-q', '--force', remote ?? `https://github.com/${repo}.git`, 'gh-pages:gh-pages');
    return true;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
