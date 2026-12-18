import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, '..');
const HOST = 'acfun233333-boop.github.io';
const KEY = 'c9a7e4f1b2d84056a3c9e1f7b4d2a8e3';
const KEY_LOCATION = `https://${HOST}/crypt-survivors/${KEY}.txt`;

const sitemap = readFileSync(resolve(root, 'sitemap.xml'), 'utf8');
const urlList = [...sitemap.matchAll(/<loc>(.*?)<\/loc>/g)].map((m) => m[1].trim());

if (!urlList.length) {
  console.error('No URLs found in sitemap.xml');
  process.exit(1);
}

const payload = { host: HOST, key: KEY, keyLocation: KEY_LOCATION, urlList };
const res = await fetch('https://api.indexnow.org/IndexNow', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json; charset=utf-8' },
  body: JSON.stringify(payload)
});

console.log(`IndexNow status: ${res.status} (${urlList.length} URLs)`);
if (!res.ok) {
  console.error(await res.text());
  process.exit(1);
}
