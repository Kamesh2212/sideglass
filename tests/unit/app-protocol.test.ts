import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createAppProtocolHandler, PROD_CSP, resolveAppPath } from '../../src/main/app-protocol';

let base: string;
let root: string;

beforeAll(async () => {
  base = await mkdtemp(path.join(tmpdir(), 'sideglass-proto-'));
  root = path.join(base, 'renderer');
  await mkdir(path.join(root, 'assets'), { recursive: true });
  await writeFile(path.join(root, 'index.html'), '<html>ok</html>');
  await writeFile(path.join(root, 'assets', 'app.js'), 'console.log(1)');
  await writeFile(path.join(base, 'secret.txt'), 'secret');
});

afterAll(async () => {
  await rm(base, { recursive: true, force: true });
});

const get = (url: string) => createAppProtocolHandler(root)(new Request(url));

describe('app:// protocol', () => {
  it('serves a normal file with the CSP and a content type', async () => {
    const res = await get('app://sideglass/assets/app.js');
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('console.log(1)');
    expect(res.headers.get('Content-Security-Policy')).toBe(PROD_CSP);
    expect(res.headers.get('Content-Type')).toContain('javascript');
  });

  it('serves index.html for the root', async () => {
    const res = await get('app://sideglass/');
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('ok');
  });

  it('returns 404 (with CSP) for a missing file', async () => {
    const res = await get('app://sideglass/nope.js');
    expect(res.status).toBe(404);
    expect(res.headers.get('Content-Security-Policy')).toBe(PROD_CSP);
  });

  it.each([
    ['dot-dot', 'app://sideglass/../secret.txt'],
    ['dot-dot nested', 'app://sideglass/assets/../../secret.txt'],
    ['encoded dot-dot', 'app://sideglass/%2e%2e/secret.txt'],
    ['encoded dot-dot and slash', 'app://sideglass/%2e%2e%2fsecret.txt'],
    ['upper-case encoded', 'app://sideglass/assets/%2E%2E/%2E%2E/secret.txt'],
    ['backslashes', 'app://sideglass/..\\secret.txt'],
    ['encoded backslashes', 'app://sideglass/%5c..%5csecret.txt'],
    ['absolute path', 'app://sideglass//Windows/win.ini'],
    ['encoded absolute path', 'app://sideglass/%2FWindows%2Fwin.ini'],
    ['encoded drive letter', 'app://sideglass/C%3A%5CWindows%5Cwin.ini'],
    ['drive letter', 'app://sideglass/C:/Windows/win.ini'],
    ['encoded NUL', 'app://sideglass/index.html%00.txt'],
  ])('never serves outside the root: %s', async (_name, url) => {
    const resolved = resolveAppPath(root, url);
    if (resolved !== null) expect(resolved.startsWith(root + path.sep)).toBe(true);
    const res = await get(url);
    expect(await res.text()).not.toContain('secret');
  });

  it('refuses the encoded and backslash forms outright', () => {
    expect(resolveAppPath(root, 'app://sideglass/%2e%2e%2fsecret.txt')).toBeNull();
    expect(resolveAppPath(root, 'app://sideglass/..\\secret.txt')).toBeNull();
    expect(resolveAppPath(root, 'app://sideglass/C:/Windows/win.ini')).toBeNull();
  });

  it('refuses another host or scheme', () => {
    expect(resolveAppPath(root, 'app://evil/index.html')).toBeNull();
    expect(resolveAppPath(root, 'https://sideglass/index.html')).toBeNull();
    expect(resolveAppPath(root, 'not a url')).toBeNull();
  });
});
