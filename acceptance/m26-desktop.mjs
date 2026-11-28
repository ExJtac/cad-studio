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
  await page.locator('#file-input').setInputFiles(resolve('acceptance/fixtures/m25-produced-v13.cadstudio'));
  await page.getByTestId('dwg-report-open').waitFor();
  const command = async value => {
    await page.locator('#command-input').fill(value);
    await page.locator('#command-input').press('Enter');
  };
  await command('dimordinate x 10,20 90 @-3,4 @5,5 1');
  await command('dimordinate y 10,20 90 @-3,4 @5,5 1');
  const target = resolve('verification/m26-desktop-save.cadstudio');
  await app.evaluate(({ dialog }, target) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: target });
  }, target);
  await page.locator('#save-native').click();
  await page.getByText('Drawing saved.', { exact: true }).waitFor();
  const saved = JSON.parse(await readFile(target, 'utf8'));
  assert.equal(saved.version, 14);
  assert.equal(saved.dwgImport.sourceName, 'sample_2000.dwg');
  const ordinates = saved.entities.filter(entity => entity.kind === 'dimension' && entity.mode === 'ordinate');
  assert.equal(ordinates.length, 2);
  for (const ordinate of ordinates) assert.deepEqual(ordinate.localFeature, { x: 4, y: 3 });
  await page.locator('#new-native').click();
  await page.locator('#file-input').setInputFiles(target);
  await page.getByTestId('dwg-report-open').waitFor();
  await page.locator('#save-native').click();
  await page.getByText('Drawing saved.', { exact: true }).waitFor();
  assert.deepEqual(JSON.parse(await readFile(target, 'utf8')), saved);
  console.log('PASS packaged v13 DWG report open, X/Y ordinate commands and v14 IPC save/reopen (OS save dialog stubbed)');
} finally {
  await app.close();
}
