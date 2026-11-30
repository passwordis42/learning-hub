import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createHubServer, normalizeHubBase } from './hub.mjs';
import { listenAddress, remoteOptionsFromEnv } from './hub-guard.mjs';

const marker = 'LEAK_MARKER_should_not_be_served';

async function listen(server, host = '127.0.0.1', port = 0) {
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, resolve);
  });
  return server.address().port;
}

async function fixture(hubBase) {
  const directory = await mkdtemp(path.join(tmpdir(), 'learning-hub-'));
  const dist = path.join(directory, 'dist');
  await mkdir(path.join(dist, 'ai'), { recursive: true });
  await mkdir(path.join(dist, 'nmr-from-zero', 'assets'), { recursive: true });
  await mkdir(path.join(dist, 'game'), { recursive: true });
  await writeFile(path.join(directory, 'leak.txt'), marker);
  await writeFile(path.join(dist, '.hub-base'), hubBase);
  await writeFile(path.join(dist, 'index.html'), '<h1>统一学习入口</h1><a href="ai/">AI Learn</a><a href="nmr-from-zero/">NMR Learn</a><a href="game/">Game Learn</a>');
  await writeFile(path.join(dist, 'ai', 'index.html'), '<h1>AI 学习图谱</h1>');
  await writeFile(path.join(dist, 'ai', 'app.js'), 'console.log("ai")');
  await writeFile(path.join(dist, 'nmr-from-zero', 'index.html'), '<h1>从零看懂核磁共振</h1>');
  await writeFile(path.join(dist, 'nmr-from-zero', 'assets', 'katex.woff2'), Buffer.from('font-bytes'));
  await writeFile(path.join(dist, 'game', 'index.html'), '<h1>游戏设计学习图谱</h1>');
  await writeFile(path.join(dist, 'game', '.nojekyll'), '');
  return { directory, dist };
}

test('loopback stays the listen address unless remote bind is explicit', () => {
  assert.equal(listenAddress({}), '127.0.0.1');
  assert.equal(listenAddress({ HUB_EXPOSURE: 'remote' }), '127.0.0.1');
  assert.equal(listenAddress({ HUB_EXPOSURE: 'remote', HUB_BIND: '0.0.0.0' }), '0.0.0.0');
  assert.throws(() => remoteOptionsFromEnv({ HUB_EXPOSURE: 'remote' }), /HUB_ADMIN_TOKEN/);
  assert.throws(() => remoteOptionsFromEnv({ HUB_EXPOSURE: 'remote', HUB_ADMIN_TOKEN: 'x'.repeat(32), HUB_PUBLIC_ORIGIN: 'http://learn.example' }), /https/);
  assert.equal(remoteOptionsFromEnv({
    HUB_EXPOSURE: 'remote',
    HUB_ADMIN_TOKEN: 'x'.repeat(32),
    HUB_PUBLIC_ORIGIN: 'https://learn.hub.test:8443',
    HUB_ALLOWED_HOSTS: 'learn.hub.test',
    HUB_TRUST_PROXY: '1',
  }).publicOrigin, 'https://learn.hub.test:8443');
});

test('hub base accepts only safe prefixes', () => {
  assert.equal(normalizeHubBase(undefined), '/');
  assert.equal(normalizeHubBase(''), '/');
  assert.equal(normalizeHubBase('/'), '/');
  assert.equal(normalizeHubBase('/learning-hub'), '/learning-hub/');
  assert.equal(normalizeHubBase('/learning-hub/'), '/learning-hub/');
  for (const value of ['/../', '/learning-hub/../../', 'https://evil.example/', '/learning-hub/%2e%2e/', '/a//b/']) {
    assert.throws(() => normalizeHubBase(value), value);
  }
});

test('static prefix, redirects, 404, traversal, and model routes are offline', async () => {
  const root = await fixture('/');
  const nested = await fixture('/learning-hub/');
  const rootServer = createHubServer({ distDir: root.dist, hubBase: '/' });
  const nestedServer = createHubServer({ distDir: nested.dist, hubBase: '/learning-hub/' });
  try {
    const rootPort = await listen(rootServer);
    const nestedPort = await listen(nestedServer);
    const rootUrl = `http://127.0.0.1:${rootPort}`;
    const nestedUrl = `http://127.0.0.1:${nestedPort}`;
    const session = { 'X-Hub-Session': rootServer.hubSession };

    const home = await fetch(`${rootUrl}/`);
    assert.equal(home.status, 200);
    assert.equal(home.headers.get('set-cookie'), null);
    assert.match(await home.text(), /统一学习入口/);
    const navigated = await rawRequest(rootPort, {
      path: '/',
      headers: { Host: `127.0.0.1:${rootPort}`, 'Sec-Fetch-Dest': 'document', 'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Site': 'none' },
    });
    const cookie = String(navigated.headers['set-cookie'] || '');
    assert.equal(navigated.status, 200);
    assert.match(cookie, /hub_session=/);
    assert.match(cookie, /HttpOnly/);
    assert.equal(navigated.body.includes(rootServer.hubSession), false);
    const fromCookie = await fetch(`${rootUrl}/api/assistant-config`, { headers: { cookie: cookie.split(';')[0] } });
    assert.equal(fromCookie.status, 404);

    const slash = await fetch(`${rootUrl}/ai`, { redirect: 'manual' });
    assert.equal(slash.status, 308);
    assert.equal(slash.headers.get('location'), '/ai/');
    const nestedSlash = await fetch(`${nestedUrl}/learning-hub/nmr-from-zero`, { redirect: 'manual' });
    assert.equal(nestedSlash.status, 308);
    assert.equal(nestedSlash.headers.get('location'), '/learning-hub/nmr-from-zero/');
    const baseSlash = await fetch(`${nestedUrl}/learning-hub`, { redirect: 'manual' });
    assert.equal(baseSlash.status, 308);
    assert.equal(baseSlash.headers.get('location'), '/learning-hub/');

    const ai = await fetch(`${nestedUrl}/learning-hub/ai/`);
    assert.equal(ai.status, 200);
    assert.match(await ai.text(), /AI 学习图谱/);
    const font = await fetch(`${nestedUrl}/learning-hub/nmr-from-zero/assets/katex.woff2`);
    assert.equal(font.status, 200);
    assert.equal(font.headers.get('content-type'), 'font/woff2');
    assert.equal(Buffer.from(await font.arrayBuffer()).toString(), 'font-bytes');
    const outsidePrefix = await fetch(`${nestedUrl}/nmr-from-zero/assets/katex.woff2`);
    assert.equal(outsidePrefix.status, 404);

    const missing = await fetch(`${rootUrl}/ai/missing.js`);
    assert.equal(missing.status, 404);
    const missingBody = await missing.text();
    assert.equal(missingBody.includes('统一学习入口'), false);
    assert.equal(missingBody.includes(marker), false);
    const unknown = await fetch(`${rootUrl}/other`);
    assert.equal(unknown.status, 404);

    for (const target of [
      `${rootUrl}/ai/../leak.txt`,
      `${rootUrl}/ai/%2e%2e/leak.txt`,
      `${rootUrl}/ai/%2e%2e%2fleak.txt`,
      `${rootUrl}/ai/%252e%252e/leak.txt`,
      `${nestedUrl}/learning-hub/game/%2f..%2f..%2fleak.txt`,
      `${rootUrl}/.hub-base`,
    ]) {
      const response = await fetch(target, { redirect: 'manual' });
      const body = await response.text();
      assert.equal(body.includes(marker), false, target);
      assert.notEqual(response.status, 200, target);
    }

    const routes = [
      ['GET', 'status'], ['POST', 'assist'], ['GET', 'tutor'], ['POST', 'tutor'],
      ['POST', 'assistant-session'], ['GET', 'assistant-config'], ['PUT', 'assistant-config'],
      ['POST', 'assistant-config/test'], ['POST', 'assistant-config/clear'],
    ];
    for (const base of [rootUrl, nestedUrl, nestedUrl + '/learning-hub']) {
      for (const [method, route] of routes) {
        const result = await fetch(base + '/api/' + route, { method, headers: session });
        assert.equal(result.status, 404, method + ' ' + route);
      }
    }
  } finally {
    rootServer.close();
    nestedServer.close();
    await rm(root.directory, { recursive: true, force: true });
    await rm(nested.directory, { recursive: true, force: true });
  }
});

function rawRequest(port, { method = 'GET', path: requestPath = '/api/status', headers = {}, body = '' } = {}) {
  return new Promise((resolve, reject) => {
    const request = httpRequest({ host: '127.0.0.1', port, method, path: requestPath, headers }, (response) => {
      const chunks = [];
      response.on('data', (chunk) => chunks.push(chunk));
      response.on('end', () => resolve({ status: response.statusCode, headers: response.headers, body: Buffer.concat(chunks).toString('utf8') }));
    });
    request.on('error', reject);
    if (body) request.write(body);
    request.end();
  });
}

test('remote mode does not serve any model routes, even with the admin token', async () => {
  const root = await fixture('/');
  const token = 'r'.repeat(40);
  const server = createHubServer({
    distDir: root.dist,
    hubBase: '/',
    exposure: 'remote',
    adminToken: token,
    publicOrigin: 'https://learn.example',
    allowedHosts: ['learn.example'],
    trustProxy: true,
  });
  try {
    const port = await listen(server);
    const base = { Host: 'learn.example', 'X-Forwarded-Proto': 'https', Origin: 'https://learn.example' };
    const anonymous = await rawRequest(port, { method: 'POST', path: '/api/assist', headers: { ...base, 'Content-Type': 'application/json' }, body: '{}' });
    assert.equal(anonymous.status, 404);
    assert.equal(anonymous.body.includes('sk-'), false);
    const plainHttp = await rawRequest(port, { headers: { ...base, 'X-Forwarded-Proto': 'http', 'X-Hub-Session': token } });
    assert.equal(plainHttp.status, 404);
    const otherHost = await rawRequest(port, { headers: { ...base, Host: 'evil.example', 'X-Hub-Session': token } });
    assert.equal(otherHost.status, 404);
    const otherOrigin = await rawRequest(port, { headers: { ...base, Origin: 'https://evil.example', 'X-Hub-Session': token } });
    assert.equal(otherOrigin.status, 404);
    const saved = await rawRequest(port, {
      method: 'PUT',
      path: '/api/assistant-config',
      headers: { ...base, 'X-Hub-Session': token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ save: true, vendors: { openai: { apiKey: 'sk-remote-test-value', model: 'remote-model' } } }),
    });
    assert.equal(saved.status, 404);
    assert.equal(saved.body.includes('sk-remote-test-value'), false);
  } finally {
    server.close();
    await rm(root.directory, { recursive: true, force: true });
  }
});
