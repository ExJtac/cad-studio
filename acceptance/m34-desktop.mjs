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
  await command('arc angle 0,0 10,0 -270');
  await command('arc chord 20,0 @10,0 -14.142135623730951');
  const target = resolve('verification/m34-desktop-save.cadstudio');
  await app.evaluate(({ dialog }, target) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: target });
  }, target);
  await page.locator('#save-native').click();
  await page.getByText('Drawing saved.', { exact: true }).waitFor();
  const saved = JSON.parse(await readFile(target, 'utf8'));
  assert.equal(saved.version, 16);
  const dimensions = saved.entities.filter(entity => entity.kind === 'arc');
  assert.equal(dimensions.length, 2);
  assert.ok(dimensions.some(entity => entity.center.x === 0 && Math.abs(entity.startAngle-90)<1e-10 && Math.abs(entity.sweepAngle-270)<1e-10));
  assert.ok(dimensions.some(entity => entity.center.x === 20 && Math.abs(entity.startAngle)<1e-10 && Math.abs(entity.sweepAngle-270)<1e-10));
  await page.locator('#new-native').click();
  await page.locator('#file-input').setInputFiles(target);
  await page.getByTestId('entity-reference').waitFor({ state: 'attached' });
  await page.locator('#save-native').click();
  await page.getByText('Drawing saved.', { exact: true }).waitFor();
  assert.deepEqual(JSON.parse(await readFile(target, 'utf8')), saved);
  console.log('PASS packaged negative-angle and negative-chord major arcs, v16 IPC save/reopen (OS save dialog stubbed)');
} finally {
  await app.close();
}
