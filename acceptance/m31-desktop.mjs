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
  await page.locator('#file-input').setInputFiles(resolve('verification/m31-browser-seed.cadstudio'));
  await page.getByTestId('entity-horizontal').waitFor({ state: 'attached' });
  const command = async value => {
    await page.locator('#command-input').fill(value);
    await page.locator('#command-input').press('Enter');
  };
  await command('circle ttr horizontal 2,0 vertical @-2,2 2');
  await command('circle ttr horizontal 0,0 source-circle 0,4 2');
  const target = resolve('verification/m31-desktop-save.cadstudio');
  await app.evaluate(({ dialog }, target) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: target });
  }, target);
  await page.locator('#save-native').click();
  await page.getByText('Drawing saved.', { exact: true }).waitFor();
  const saved = JSON.parse(await readFile(target, 'utf8'));
  assert.equal(saved.version, 16);
  const dimensions = saved.entities.filter(entity => entity.kind === 'circle' && entity.id !== 'source-circle');
  assert.equal(dimensions.length, 2);
  assert.ok(dimensions.some(entity => entity.center.x === 2 && entity.center.y === 2 && entity.radius === 2));
  assert.ok(dimensions.some(entity => entity.center.x === 0 && entity.center.y === 2 && entity.radius === 2));
  await page.locator('#new-native').click();
  await page.locator('#file-input').setInputFiles(target);
  await page.getByTestId('entity-horizontal').waitFor({ state: 'attached' });
  await page.locator('#save-native').click();
  await page.getByText('Drawing saved.', { exact: true }).waitFor();
  assert.deepEqual(JSON.parse(await readFile(target, 'utf8')), saved);
  console.log('PASS packaged line/line and line/circle TTR circles, v16 IPC save/reopen (OS save dialog stubbed)');
} finally {
  await app.close();
}
