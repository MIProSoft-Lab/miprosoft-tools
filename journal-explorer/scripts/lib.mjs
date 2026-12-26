// Shared by the dataset scripts: paths, .env, cached JSON files and polite requests.
import { existsSync } from 'node:fs';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

export const path = (rel) => fileURLToPath(new URL(rel, import.meta.url));
export const CACHE = path('.cache/');
export const DATA = path('../data/');
export const PRIVATE = path('../private/');

// Keys come from the environment or from a .env file at the root of the repo.
if (existsSync(path('../../.env'))) process.loadEnvFile(path('../../.env'));

export const readJson = async (file, fallback) => {
  try {
    return JSON.parse(await readFile(file, 'utf8'));
  } catch (err) {
    if (err.code === 'ENOENT' && fallback !== undefined) return fallback;
    throw err;
  }
};

// Written to a temporary file first, so an interrupted run never leaves half a file.
export async function writeJson(file, value, indent) {
  await mkdir(dirname(file), { recursive: true });
  await writeFile(`${file}.tmp`, JSON.stringify(value, null, indent));
  await rename(`${file}.tmp`, file);
}

export const config = await readJson(path('config.json'));

const sleep = (ms) => new Promise((r) => setTimeout(r, Math.max(0, ms)));

// Returns a get(url) whose requests start at least `interval` ms apart. Errors
// never include the URL's query, which can carry a key.
export function client({ interval, headers = {} }) {
  let next = 0;
  return async function get(url, retries = 6) {
    const slot = Math.max(Date.now(), next);
    next = slot + interval;
    await sleep(slot - Date.now());
    const where = String(url).split('?')[0];
    let res;
    try {
      res = await fetch(url, { headers, signal: AbortSignal.timeout(30_000) });
    } catch (err) {
      if (retries > 0) return get(url, retries - 1);
      throw new Error(`${where}: ${err.message}`);
    }
    if (res.ok) return res.json();
    if (res.status === 404) return null;
    const remaining = res.headers.get('x-ratelimit-remaining-usd');
    if (res.status === 429 && remaining !== null && Number(remaining) < 0.0002) {
      throw Object.assign(new Error('Daily budget used up'), { budget: true });
    }
    if ((res.status === 429 || res.status >= 500) && retries > 0) {
      // The server is asking for a pause: every request waits, not only this one.
      const pause = Math.min(60, Number(res.headers.get('retry-after')) || 2 * (7 - retries)) * 1000;
      next = Math.max(next, Date.now() + pause);
      return get(url, retries - 1);
    }
    throw new Error(`${where}: HTTP ${res.status}`);
  };
}

// Runs fn over the items, `width` at a time.
export async function pool(items, width, fn) {
  const queue = [...items.entries()];
  await Promise.all(Array.from({ length: width }, async () => {
    for (let job; (job = queue.shift());) await fn(job[1], job[0]);
  }));
}
