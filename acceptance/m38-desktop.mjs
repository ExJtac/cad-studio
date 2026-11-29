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
  await command('polyline mixed 0,0 arc direction 1,1 @5,-1');
  await command('arc continue @6,0');
  await command('polyline mixed 20,0 arc radius -5 cw @6,0');
  const target = resolve('verification/m38-desktop-save.cadstudio');
  await app.evaluate(({ dialog }, target) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: target });
  }, target);
  await page.locator('#save-native').click();
  await page.getByText('Drawing saved.', { exact: true }).waitFor();
  const saved = JSON.parse(await readFile(target, 'utf8'));
  assert.equal(saved.version, 16);
  const poly=saved.entities.filter(entity=>entity.kind==='polyline');assert.equal(poly.length,2);
  assert.ok(!poly[0].closed && Math.abs(poly[0].vertices[0].bulge+(Math.SQRT2-1))<1e-10);
  assert.ok(!poly[1].closed && Math.abs(poly[1].vertices[0].bulge+3)<1e-10);
  const arc=saved.entities.find(entity=>entity.kind==='arc');assert.ok(Math.abs(arc.center.x-9)<1e-10 && Math.abs(arc.center.y-3)<1e-10);
  await page.locator('#new-native').click();
  await page.locator('#file-input').setInputFiles(target);
  await page.getByTestId('entity-reference').waitFor({ state: 'attached' });
  await command('line continue 4');
  assert.match(await page.locator('#status').innerText(),/draw|source|continu/i);
  await page.locator('#save-native').click();
  await page.getByText('Drawing saved.', { exact: true }).waitFor();
  assert.deepEqual(JSON.parse(await readFile(target, 'utf8')), saved);
  console.log('PASS packaged direction/radius polylines and session reset, v16 IPC save/reopen (OS save dialog stubbed)');
} finally {
  await app.close();
}
