import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const HOST = 'acfun233333-boop.github.io';
const KEY = 'c9a7e4f1b2d84056a3c9e1f7b4d2a8e3';
const urlList = [...readFileSync(resolve(root, 'sitemap.xml'), 'utf8').matchAll(/<loc>(.*?)<\/loc>/g)].map((m) => m[1].trim());

if (!urlList.length) {
  console.error('No URLs found in sitemap.xml');
  process.exit(1);
}

const res = await fetch('https://api.indexnow.org/IndexNow', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json; charset=utf-8' },
  body: JSON.stringify({ host: HOST, key: KEY, keyLocation: `https://${HOST}/crypt-survivors/${KEY}.txt`, urlList })
});

console.log(`IndexNow status: ${res.status} (${urlList.length} URLs)`);
if (!res.ok) {
  console.error(await res.text());
  process.exit(1);
}
