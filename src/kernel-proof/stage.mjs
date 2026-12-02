// Stage a standalone local test harness without changing the production build.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { copyFile, mkdir, readFile, readdir, realpath, writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const filename = 'occt-wasm-5.18.6.tgz';
const registry = `https://registry.npmjs.org/occt-wasm/-/${filename}`;
const integrity = '2wCiIKIGiJhgbj+1GqFT7rHCsvHO/1IFErBXKFiD19aoFWE7zlFWIduOdzv1SQXQ6wNjTqAUncn53jZ7t5DJYA==';
const sourceDir = dirname(fileURLToPath(import.meta.url));
const checkout = await realpath(join(sourceDir, '../..'));
const [destination, ...flags] = process.argv.slice(2);
const mac = flags.includes('--mac');
const archive = flags.find(flag => flag.startsWith('--archive='))?.slice('--archive='.length);
if (!destination || flags.length !== Number(mac) + Number(Boolean(archive))) {
  throw new Error('Usage: node src/kernel-proof/stage.mjs EXTERNAL_EMPTY_DIR [--mac] [--archive=VERIFIED_TARBALL]');
}
if (mac && process.platform !== 'darwin') throw new Error('--mac requires a macOS host.');

const output = await realpath(resolve(destination));
const fromCheckout = relative(checkout, output);
if (!fromCheckout || (fromCheckout !== '..' && !fromCheckout.startsWith(`..${sep}`))) {
  throw new Error('The output directory must be outside the CAD Studio checkout.');
}
if ((await readdir(output)).length) throw new Error('The output directory must be empty.');

async function download() {
  const response = await fetch(registry, { redirect: 'error', signal: AbortSignal.timeout(60000) });
  if (!response.ok) throw new Error(`OCCT archive download failed with HTTP ${response.status}.`);
  return Buffer.from(await response.arrayBuffer());
}

const bytes = archive ? await readFile(archive) : await download();
assert.equal(createHash('sha512').update(bytes).digest('base64'), integrity, 'OCCT tarball integrity mismatch');
const app = join(output, 'app');
const web = join(app, 'web');
const vendor = join(web, 'vendor');
const artifact = join(output, 'artifact');
await mkdir(app);
await mkdir(web);
await mkdir(vendor);
await mkdir(artifact);
await writeFile(join(artifact, filename), bytes, { flag: 'wx' });

const vendorFiles = [
  'index.js', 'occt-wasm.js', 'occt-wasm.wasm', 'types.js', 'xcaf-document.js',
  'svg.js', 'png.js', 'views.js', 'font5x7.js',
];
function extract(path) {
  const result = spawnSync('tar', ['-xOzf', '-', path], { input: bytes, maxBuffer: 32 * 1024 ** 2 });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`Cannot extract ${path}: ${result.stderr.toString()}`);
  return result.stdout;
}

for (const file of vendorFiles) {
  await writeFile(join(vendor, file), extract(`package/dist/${file}`), { flag: 'wx' });
}
for (const file of ['README.md', 'package.json']) {
  await writeFile(join(artifact, file), extract(`package/${file}`), { flag: 'wx' });
}
for (const file of ['index.html', 'style.css', 'demo.mjs', 'client.mjs', 'revolve.mjs', 'worker.mjs']) {
  await copyFile(join(sourceDir, file), join(web, file), constants.COPYFILE_EXCL);
}
await copyFile(join(sourceDir, 'desktop.cjs'), join(app, 'desktop.cjs'), constants.COPYFILE_EXCL);
await writeFile(join(app, 'package.json'), JSON.stringify({
  name: 'cad-studio-revolve-proof', version: '0.1.0', main: 'desktop.cjs', type: 'module', private: true,
}, null, 2) + '\n', { flag: 'wx' });

const results = { web, electronApp: app, archiveSha256: createHash('sha256').update(bytes).digest('hex') };
if (mac) {
  const { packager } = await import('@electron/packager');
  const { devDependencies } = JSON.parse(await readFile(join(checkout, 'package.json'), 'utf8'));
  const [packageDir] = await packager({
    dir: app, name: 'CAD Studio Revolve Proof', out: join(output, 'release'), tmpdir: output,
    platform: 'darwin', arch: process.arch, electronVersion: devDependencies.electron, prune: false,
  });
  results.macExecutable = join(packageDir, 'CAD Studio Revolve Proof.app', 'Contents', 'MacOS', 'CAD Studio Revolve Proof');
}
console.log(JSON.stringify(results, null, 2));
