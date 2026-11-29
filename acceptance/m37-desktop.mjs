import { _electron as electron } from 'playwright';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const app = await electron.launch({
  executablePath: resolve(process.env.CAD_DESKTOP_PATH || 'release/CAD Studio-darwin-arm64/CAD Studio.app/Contents/MacOS/CAD Studio'),
  args: process.env.CAD_TEST_NO_SANDBOX === '1' ? ['--no-sandbox'] : [], timeout: 20000,
});
try {
  const page = await app.firstWindow();
  page.setDefaultTimeout(8000);
  await page.locator('#file-input').setInputFiles(resolve('verification/m30-browser-seed.cadstudio'));
  await page.getByTestId('entity-reference').waitFor({ state: 'attached' });
  const command = async value => {
    await page.locator('#command-input').fill(value);
    await page.locator('#command-input').press('Enter');
  };
  await command('polyline mixed 0,0 line 10,0 arc tangent 15,-5');
  await command('arc continue @5,-5');
  await command('polyline mixed 30,0 arc angle 180 40,0 close-arc');
  const target = resolve('verification/m37-desktop-save.cadstudio');
  await app.evaluate(({ dialog }, target) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: target });
  }, target);
  await page.locator('#save-native').click();
  await page.getByText('Drawing saved.', { exact: true }).waitFor();
  const saved = JSON.parse(await readFile(target, 'utf8'));
  assert.equal(saved.version, 16);
  const poly=saved.entities.filter(entity=>entity.kind==='polyline');assert.equal(poly.length,2);
  assert.ok(!poly[0].closed && Math.abs(poly[0].vertices[1].bulge+(Math.SQRT2-1))<1e-10);
  assert.ok(poly[1].closed && poly[1].vertices.length===2 && poly[1].vertices.every(vertex=>Math.abs(vertex.bulge-1)<1e-10));
  const arc=saved.entities.find(entity=>entity.kind==='arc');assert.ok(Math.abs(arc.center.x-20)<1e-10 && Math.abs(arc.center.y+5)<1e-10);
  await page.locator('#new-native').click();
  await page.locator('#file-input').setInputFiles(target);
  await page.getByTestId('entity-reference').waitFor({ state: 'attached' });
  await command('line continue 4');
  assert.match(await page.locator('#status').innerText(),/draw|source|continu/i);
  await page.locator('#save-native').click();
  await page.getByText('Drawing saved.', { exact: true }).waitFor();
  assert.deepEqual(JSON.parse(await readFile(target, 'utf8')), saved);
  console.log('PASS packaged mixed polyline, tangent closure and session reset, v16 IPC save/reopen (OS save dialog stubbed)');
} finally {
  await app.close();
}
