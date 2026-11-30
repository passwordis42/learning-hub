import { createReadStream, readFileSync } from 'node:fs';
import { stat, realpath } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { browserNavigation, createGuard, listenAddress, remoteOptionsFromEnv, requestBoundaryOk, sessionCookie } from './hub-guard.mjs';

const SITES = ['ai', 'nmr-from-zero', 'game'];

const contentTypes = new Map([
  ['.html', 'text/html; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.mjs', 'text/javascript; charset=utf-8'],
  ['.json', 'application/json; charset=utf-8'],
  ['.svg', 'image/svg+xml'],
  ['.png', 'image/png'],
  ['.webp', 'image/webp'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.gif', 'image/gif'],
  ['.ico', 'image/x-icon'],
  ['.woff2', 'font/woff2'],
  ['.woff', 'font/woff'],
  ['.ttf', 'font/ttf'],
  ['.txt', 'text/plain; charset=utf-8'],
  ['.md', 'text/plain; charset=utf-8'],
  ['.map', 'application/json; charset=utf-8'],
]);

export function normalizeHubBase(raw = '/') {
  if (raw == null || raw === '' || raw === '/') return '/';
  if (typeof raw !== 'string' || raw.includes('\\') || raw.includes('\0') || raw.includes('?') || raw.includes('#') || raw.includes('://') || raw.includes('%')) {
    throw new Error('HUB_BASE must be a path prefix.');
  }
  const value = raw.startsWith('/') ? raw : `/${raw}`;
  const withSlash = value.endsWith('/') ? value : `${value}/`;
  const parts = withSlash.split('/').filter(Boolean);
  if (!withSlash.startsWith('/') || withSlash.includes('//') || !parts.length || parts.some((part) => part === '.' || part === '..' || !/^[A-Za-z0-9._-]+$/.test(part))) {
    throw new Error('HUB_BASE must be /, or a slash-bounded prefix such as /learning-hub/.');
  }
  return withSlash;
}

function text(response, status, message, headers = {}) {
  const body = message.endsWith('\n') ? message : `${message}\n`;
  response.writeHead(status, {
    'Content-Type': 'text/plain; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...headers,
  });
  response.end(body);
}

function json(response, status, payload, headers = {}) {
  const body = JSON.stringify(payload);
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...headers,
  });
  response.end(body);
}

function redirect(response, location) {
  if (!location.startsWith('/') || location.startsWith('//') || location.includes('\\') || location.includes('://')) {
    return text(response, 400, '无法重定向。');
  }
  response.writeHead(308, {
    Location: location,
    'Content-Length': 0,
    'Cache-Control': 'no-store',
  });
  response.end();
}

function safeSegments(pathname) {
  if (pathname.includes('\\') || pathname.includes('\0') || pathname.includes('%')) return null;
  const parts = pathname.split('/');
  if (parts.some((part) => part === '.' || part === '..')) return null;
  return parts.filter(Boolean);
}

async function serveStatic(response, distDir, site, fileParts, method, request, guard) {
  if (method !== 'GET' && method !== 'HEAD') {
    return text(response, 405, '该路径只支持读取。', { Allow: 'GET, HEAD' });
  }
  if (fileParts.some((part) => part.startsWith('.') && part !== '.nojekyll')) {
    return text(response, 404, '页面不存在。');
  }
  const root = path.resolve(distDir, site);
  let rootReal;
  let fileReal;
  try {
    rootReal = await realpath(root);
    fileReal = await realpath(path.resolve(rootReal, ...fileParts));
  } catch {
    return text(response, 404, '页面不存在。');
  }
  const relative = path.relative(rootReal, fileReal);
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) {
    return text(response, 404, '页面不存在。');
  }
  const info = await stat(fileReal);
  if (!info.isFile()) return text(response, 404, '页面不存在。');
  const name = path.basename(fileReal);
  const type = name === '.nojekyll' ? 'text/plain; charset=utf-8' : contentTypes.get(path.extname(name).toLowerCase());
  if (!type) return text(response, 404, '页面不存在。');
  const headers = {
    'Content-Type': type,
    'Content-Length': info.size,
    'Cache-Control': 'no-cache',
    'X-Content-Type-Options': 'nosniff',
  };
  if (guard?.exposure === 'loopback' && type.startsWith('text/html') && browserNavigation(request) && requestBoundaryOk(guard, request)) {
    headers['Set-Cookie'] = sessionCookie(guard);
  }
  response.writeHead(200, headers);
  if (method === 'HEAD') return response.end();
  createReadStream(fileReal).pipe(response);
}

export function createHubServer({ distDir, hubBase, exposure, adminToken, publicOrigin, allowedHosts, trustProxy } = {}) {
  const base = normalizeHubBase(hubBase);
  const guard = createGuard(exposure === 'remote'
    ? { exposure, adminToken, publicOrigin, allowedHosts, trustProxy }
    : { exposure: 'loopback' });
  let recorded = '';
  try {
    recorded = readFileSync(path.join(distDir, '.hub-base'), 'utf8').trim();
  } catch {
    throw new Error('dist/.hub-base is missing. Run npm run build with the same HUB_BASE.');
  }
  if (recorded !== base) {
    throw new Error(`This dist was built for ${recorded} and cannot be served at ${base}. Rebuild with the same HUB_BASE.`);
  }

  const httpServer = createServer({ requestTimeout: 80_000, headersTimeout: 10_000 }, async (request, response) => {
    if (!request.url || !request.url.startsWith('/') || request.url.startsWith('//')) {
      return text(response, 400, '无效地址。');
    }
    let url;
    try {
      url = new URL(request.url, 'http://127.0.0.1');
    } catch {
      return text(response, 400, '无效地址。');
    }
    const pathname = url.pathname;
    if (pathname.includes('\\') || pathname.includes('\0')) return text(response, 400, '无效地址。');
    if (pathname.includes('%')) {
      try {
        const decoded = decodeURIComponent(pathname);
        if (decoded.includes('..') || decoded.includes('\\') || decoded.includes('\0') || decoded.includes('%')) {
          return text(response, 400, '无效地址。');
        }
      } catch {
        return text(response, 400, '无效地址。');
      }
      return text(response, 400, '无效地址。');
    }

    const assistantPath = pathname.startsWith('/api/')
      ? pathname
      : (base !== '/' && pathname.startsWith(`${base}api/`) ? `/${pathname.slice(base.length)}` : '');
    if (assistantPath) return json(response, 404, { error: '接口不存在。' });

    const bareBase = base === '/' ? '' : base.slice(0, -1);
    if (bareBase && pathname === bareBase) return redirect(response, base);
    if (base !== '/' && !pathname.startsWith(base)) return text(response, 404, '页面不存在。');

    const remainder = base === '/' ? pathname.slice(1) : pathname.slice(base.length);
    if (remainder === '') {
      return serveStatic(response, distDir, '.', ['index.html'], request.method, request, guard);
    }
    const segments = safeSegments(`/${remainder}`);
    if (!segments) return text(response, 400, '无效地址。');
    const site = segments[0];
    if (!SITES.includes(site)) return serveStatic(response, distDir, '.', segments, request.method, request, guard);
    if (segments.length === 1 && !remainder.endsWith('/')) return redirect(response, `${base}${site}/`);
    const fileParts = segments.slice(1);
    if (!fileParts.length) fileParts.push('index.html');
    return serveStatic(response, distDir, site, fileParts, request.method, request, guard);
  });
  httpServer.hubSession = guard.token;
  return httpServer;
}

function assertNode() {
  const major = Number(process.versions.node.split('.')[0]);
  if (major !== 24) {
    process.stderr.write(`learning-hub 需要 Node 24，当前是 ${process.versions.node}。\n`);
    process.exit(1);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assertNode();
  const hubBase = normalizeHubBase(process.env.HUB_BASE ?? '/');
  const remote = remoteOptionsFromEnv(process.env);
  const port = Number(process.env.PORT || 8080);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    process.stderr.write('PORT 必须为 1–65535 之间的整数。\n');
    process.exit(1);
  }
  const distDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist');
  const server = createHubServer({ distDir, hubBase, ...remote });
  server.listen(port, listenAddress(process.env), () => {
    const display = hubBase === '/' ? '/' : hubBase;
    process.stdout.write(`统一学习入口 http://127.0.0.1:${port}${display}\n`);
  });
}
