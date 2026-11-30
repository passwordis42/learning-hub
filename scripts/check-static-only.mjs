import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { excludedAssets } from './static-only.mjs';

const dist = new URL('../dist/', import.meta.url);
const files = await readdir(dist, { recursive: true, withFileTypes: true });
for (const file of files.filter((entry) => entry.isFile())) {
  assert(!excludedAssets.has(file.name), `Do not publish ${file.name}`);
  if (!/\.(?:html|m?js)$/.test(file.name)) continue;
  const source = await readFile(path.join(file.parentPath, file.name), 'utf8');
  assert(!/LEARNING_HUB_PUBLIC_BAILIAN|dashscope[^"'\s]*\.aliyuncs\.com|id=["'](?:btnAssist|open-settings|connect-ai|ask-ai)["']/.test(source),
    `Unexpected model configuration or control in ${file.name}`);
}
