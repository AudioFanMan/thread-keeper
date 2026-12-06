// Gets a version of the add-on signed by Mozilla (unlisted) and saves the signed .xpi.
// If Mozilla already has this version (for example from an earlier run), it only downloads the signed file.
// Usage: node amo-sign.mjs <unsigned.xpi> <guid> <version> <output.xpi>
// Needs AMO_JWT_ISSUER and AMO_JWT_SECRET in the environment. Uses only Node's built-ins.
import { createHmac, randomUUID } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';

const [xpi, guid, version, out] = process.argv.slice(2);
const API = process.env.AMO_API || 'https://addons.mozilla.org/api/v5'; // AMO_API: for testing only
const ISSUER = process.env.AMO_JWT_ISSUER;
const SECRET = process.env.AMO_JWT_SECRET;
const POLL_MS = +(process.env.AMO_POLL_MS || 15000);
const UPLOAD_CHECK_MS = 30 * 60 * 1000; // Mozilla's automatic check of a fresh upload
const WAIT_FOR_SIGNING_MS = 20 * 60 * 1000; // after that the version stays in Mozilla's queue; a later run picks it up
const PENDING = 3; // exit code: not signed yet, try again later

const b64url = (b) => Buffer.from(b).toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
function token() {
  const now = Math.floor(Date.now() / 1000);
  const head = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = b64url(JSON.stringify({ iss: ISSUER, jti: randomUUID(), iat: now, exp: now + 60 }));
  const sig = b64url(createHmac('sha256', SECRET).update(`${head}.${body}`).digest());
  return `JWT ${head}.${body}.${sig}`;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function api(method, path, body) {
  const opts = { method, headers: { Authorization: token() } };
  if (body instanceof FormData) opts.body = body;
  else if (body) { opts.body = JSON.stringify(body); opts.headers['Content-Type'] = 'application/json'; }
  const res = await fetch(path.startsWith('http') ? path : API + path, opts);
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch (e) { /* not JSON */ }
  return { status: res.status, json, text };
}

const enc = encodeURIComponent;
const versionPath = `/addons/addon/${enc(guid)}/versions/v${enc(version)}/`;

async function findVersion() {
  const r = await api('GET', versionPath);
  if (r.status === 200) return r.json;
  if (r.status === 404 || r.status === 401 || r.status === 403) return null;
  throw new Error(`Looking up version ${version}: HTTP ${r.status} ${r.text.slice(0, 500)}`);
}

async function submit() {
  console.log(`Uploading ${xpi} to Mozilla…`);
  const form = new FormData();
  form.append('upload', new Blob([await readFile(xpi)]), 'thread-keeper.xpi');
  form.append('channel', 'unlisted');
  let r = await api('POST', '/addons/upload/', form);
  if (r.status !== 201 && r.status !== 202 && r.status !== 200) throw new Error(`Upload: HTTP ${r.status} ${r.text.slice(0, 1000)}`);
  const uuid = r.json.uuid;
  console.log(`Uploaded (${uuid}); waiting for Mozilla's automatic check…`);
  const start = Date.now();
  for (;;) {
    r = await api('GET', `/addons/upload/${uuid}/`);
    if (r.status !== 200) throw new Error(`Checking upload: HTTP ${r.status} ${r.text.slice(0, 500)}`);
    if (r.json.processed) break;
    if (Date.now() - start > UPLOAD_CHECK_MS) throw new Error('Mozilla did not finish checking the upload in time');
    await sleep(5000);
  }
  if (!r.json.valid) throw new Error('Mozilla rejected the upload: ' + JSON.stringify(r.json.validation, null, 1).slice(0, 3000));
  console.log('Upload passed the check; creating the version…');
  const exists = (await api('GET', `/addons/addon/${enc(guid)}/`)).status === 200;
  r = exists
    ? await api('POST', `/addons/addon/${enc(guid)}/versions/`, { upload: uuid })
    : await api('PUT', `/addons/addon/${enc(guid)}/`, { version: { upload: uuid } });
  if (r.status >= 300) throw new Error(`Creating version: HTTP ${r.status} ${r.text.slice(0, 1000)}`);
}

async function main() {
  if (!ISSUER || !SECRET) throw new Error('AMO_JWT_ISSUER and AMO_JWT_SECRET are not set');
  let v = await findVersion();
  const known = !!v;
  if (known) console.log(`Mozilla already has version ${version}; fetching its signed file.`);
  else await submit();

  const start = Date.now();
  for (;;) {
    v = await findVersion();
    const file = v && v.file;
    const status = file ? file.status : 'not visible yet';
    if (file && file.status === 'public' && file.url) {
      console.log('Signed. Downloading…');
      const res = await fetch(file.url, { headers: { Authorization: token() }, redirect: 'follow' });
      if (!res.ok) throw new Error(`Downloading the signed file: HTTP ${res.status}`);
      const bytes = Buffer.from(await res.arrayBuffer());
      await writeFile(out, bytes);
      console.log(`Saved ${out} (${bytes.length} bytes)`);
      return;
    }
    if (file && file.status === 'disabled') throw new Error('Mozilla disabled this version; see the add-on page on addons.mozilla.org');
    // A version that was already waiting is checked once; a fresh one is waited for a while.
    if (known || Date.now() - start > WAIT_FOR_SIGNING_MS) {
      console.log(`Not signed yet (status: ${status}). Mozilla may be reviewing it; a later run will publish it once it's signed.`);
      process.exit(PENDING);
    }
    console.log(`Waiting for Mozilla to sign it (status: ${status})…`);
    await sleep(POLL_MS);
  }
}

main().catch((e) => { console.error('Signing failed:', e.message); process.exit(1); });
