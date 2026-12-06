import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { app } from 'src/app';
import request from 'supertest';

import { testClient } from '../../testClient';

let distDir: string;

beforeAll(() => {
  distDir = mkdtempSync(join(tmpdir(), 'naturali-engine-app-test-'));
  writeFileSync(
    join(distDir, 'index.html'),
    '<!doctype html><html><body>naturali engine</body></html>'
  );
  mkdirSync(join(distDir, 'assets'));
  writeFileSync(join(distDir, 'assets', 'main.js'), 'console.log("main")');
  writeFileSync(join(distDir, 'assets', 'data.bin'), 'binary-ish content');
  process.env.APP_DIST_PATH = distDir;
});

afterAll(() => {
  delete process.env.APP_DIST_PATH;
  rmSync(distDir, { recursive: true, force: true });
});

describe('SPA static serving at /app', () => {
  test('GET /app serves index.html', async () => {
    const res = await testClient.get('/app');
    expect(res.status).toBe(200);
    expect(res.type).toMatch(/html/);
    expect(res.text).toContain('naturali engine');
  });

  test('GET /app/ serves index.html', async () => {
    const res = await testClient.get('/app/');
    expect(res.status).toBe(200);
    expect(res.type).toMatch(/html/);
  });

  test('GET /app/unknown-route falls back to index.html', async () => {
    const res = await testClient.get('/app/some/nested/route');
    expect(res.status).toBe(200);
    expect(res.type).toMatch(/html/);
    expect(res.text).toContain('naturali engine');
  });

  test('GET /app/assets/main.js serves the asset file', async () => {
    const res = await testClient.get('/app/assets/main.js');
    expect(res.status).toBe(200);
    expect(res.type).toMatch(/javascript/);
  });

  test('GET /app/assets/data.bin falls back to a generic content type', async () => {
    const res = await testClient.get('/app/assets/data.bin');
    expect(res.status).toBe(200);
    expect(res.type).toBe('application/octet-stream');
  });

  test('GET / redirects to /app', async () => {
    const res = await testClient.get('/');
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe('/app');
  });

  test('non-/app paths are not handled by the SPA middleware', async () => {
    const res = await testClient.get('/health');
    expect(res.status).toBe(200);
    expect(res.type).not.toMatch(/html/);
  });

  test('an unmatched non-/app path falls through the SPA middleware to a 404', async () => {
    // Unlike /health (handled earlier by addHealthCheck), this path isn't
    // matched by any router, so it reaches the SPA middleware's own
    // `!ctx.path.startsWith('/app')` fallthrough before Koa's default 404.
    const res = await testClient.get('/this-path-does-not-exist-anywhere');
    expect(res.status).toBe(404);
    expect(res.type).not.toMatch(/html/);
  });

  test('GET /app returns 404 when dist dir does not exist', async () => {
    const saved = process.env.APP_DIST_PATH;
    process.env.APP_DIST_PATH = '/tmp/naturali-engine-nonexistent-dist-xyz';
    const res = await testClient.get('/app');
    process.env.APP_DIST_PATH = saved;
    expect(res.status).toBe(404);
  });
});

describe('an unanswered /api request answers the JSON error envelope', () => {
  test('an unknown /api/v1 path is a 404 with a registry code', async () => {
    const res = await testClient.get('/api/v1/no-such-module');
    expect(res.status).toBe(404);
    expect(res.type).toBe('application/json');
    expect(res.body.error.code).toBe('REQUEST_REJECTED');
  });

  test('a method the route does not serve is a 405 naming the allowed ones', async () => {
    const res = await testClient.patch('/api/v1/projects');
    expect(res.status).toBe(405);
    expect(res.type).toBe('application/json');
    expect(res.body.error.code).toBe('REQUEST_REJECTED');
    expect(res.headers.allow).toMatch(/GET/);
  });

  test('a method nothing implements is a 501', async () => {
    const res = await request(app.callback()).copy('/api/v1/projects');
    expect(res.status).toBe(501);
    expect(res.type).toBe('application/json');
    expect(res.body.error.code).toBe('REQUEST_REJECTED');
  });
});
