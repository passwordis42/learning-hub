import { spawn } from 'node:child_process';
import { cp, mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalizeHubBase } from '../server/hub.mjs';
import { excludedAssets } from './static-only.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

function assertNode() {
  const major = Number(process.versions.node.split('.')[0]);
  if (major !== 24) {
    process.stderr.write(`learning-hub 需要 Node 24，当前是 ${process.versions.node}。\n`);
    process.exit(1);
  }
}

function run(command, args, cwd, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, env, stdio: 'inherit' });
    child.on('exit', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${command} ${args.join(' ')} failed in ${cwd}`));
    });
  });
}

function siteEnv(extra = {}) {
  const env = { ...process.env, ...extra };
  delete env.LEARNING_HUB_PUBLIC_BAILIAN_KEY;
  return env;
}

assertNode();
const hubBase = normalizeHubBase(process.env.HUB_BASE ?? '/');
const dist = path.join(root, 'dist');
await rm(dist, { recursive: true, force: true });
await run('npm', ['run', 'build'], path.join(root, 'sites/nmr-from-zero'), siteEnv({ HUB_BASE: hubBase }));
await mkdir(dist, { recursive: true });
for (const name of await readdir(path.join(root, 'portal'))) {
  await cp(path.join(root, 'portal', name), path.join(dist, name), { recursive: true, filter: (source) => !excludedAssets.has(path.basename(source)) });
}
const offline = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>课程已下线 · 学习入口</title>
</head>
<body>
<main>
<h1>这门课已下线</h1>
<p>AI 教程已从学习站撤下。</p>
<p><a href="../">返回首页</a></p>
</main>
</body>
</html>
`;
await mkdir(path.join(dist, 'ai'), { recursive: true });
await writeFile(path.join(dist, 'ai', 'index.html'), offline);
await cp(path.join(root, 'sites/nmr-from-zero/dist'), path.join(dist, 'nmr-from-zero'), { recursive: true });
await cp(path.join(root, 'sites/game-design-atlas/docs'), path.join(dist, 'game'), { recursive: true, filter: (source) => !excludedAssets.has(path.basename(source)) });
await cp(path.join(root, 'sites/game-design-atlas/AI-DEVELOPMENT.md'), path.join(dist, 'game', 'AI-DEVELOPMENT.md'));
await writeFile(path.join(dist, '.hub-base'), hubBase);
process.stdout.write(`已汇总静态课程，HUB_BASE=${hubBase}\n`);
