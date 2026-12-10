#!/usr/bin/env node
/**
 * 依赖自检 / 安装脚本。
 *
 * 背景：拉取远端更新后如果 package.json 新增了依赖，旧 node_modules 里没有，
 * 直接 `npm run dev` 会在加载模块时报错（例如新增 html-to-image 后）。
 *
 * 行为：
 * 1. 读取 package.json 的 dependencies + devDependencies；
 * 2. 逐个检查 node_modules/<pkg>/package.json 是否存在；
 * 3. 缺少任意依赖时自动执行 `npm install` 补齐（保留已安装的包，只增量下载）；
 * 4. 安装后再校验一次，仍缺失则返回非零退出码。
 *
 * 可通过 `npm run setup` 手动执行；`npm run dev/build/test` 前也会自动执行。
 */
import { existsSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
const declared = { ...pkg.dependencies, ...pkg.devDependencies };

function findMissing() {
  return Object.keys(declared).filter(
    (name) => !existsSync(path.join(root, 'node_modules', ...name.split('/'), 'package.json')),
  );
}

const missing = findMissing();
const total = Object.keys(declared).length;

if (missing.length === 0) {
  console.log(`[deps] ${total} 个依赖均已安装`);
  process.exit(0);
}

console.log(`[deps] 检测到 ${missing.length}/${total} 个依赖缺失：${missing.join(', ')}`);
console.log('[deps] 正在执行 npm install ...');

try {
  const npmCli = process.env.npm_execpath;
  if (npmCli && npmCli.endsWith('.js')) {
    // 通过 npm 脚本执行时，直接用当前 npm 的 cli.js，避免 Windows 下 .cmd 调用问题
    execFileSync(process.execPath, [npmCli, 'install', '--no-audit', '--no-fund'], {
      cwd: root,
      stdio: 'inherit',
    });
  } else {
    const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
    execFileSync(npmCmd, ['install', '--no-audit', '--no-fund'], {
      cwd: root,
      stdio: 'inherit',
      shell: process.platform === 'win32',
    });
  }
} catch {
  console.error('[deps] 依赖安装失败，请检查网络后手动执行：npm install');
  process.exit(1);
}

const remaining = findMissing();
if (remaining.length > 0) {
  console.error(`[deps] 安装后仍缺少：${remaining.join(', ')}，请手动执行 npm install 排查`);
  process.exit(1);
}

console.log(`[deps] 依赖已就绪（${total} 个）`);
