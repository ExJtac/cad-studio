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
  await page.locator('#file-input').setInputFiles(resolve('verification/m23-browser-seed.cadstudio'));
  await page.getByTestId('entity-arc').waitFor();
  const command = async value => {
    await page.locator('#command-input').fill(value);
    await page.locator('#command-input').press('Enter');
  };
  await command('dimarc arc 40,0 1 partial 0.25 0.75 symbol above');
  await command('dimarc lens 5,12 1 2 symbol none partial 0.2 0.8');
  const target = resolve('verification/m27-desktop-save.cadstudio');
  await app.evaluate(({ dialog }, target) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: target });
  }, target);
  await page.locator('#save-native').click();
  await page.getByText('Drawing saved.', { exact: true }).waitFor();
  const saved = JSON.parse(await readFile(target, 'utf8'));
  assert.equal(saved.version, 16);
  const dimensions = saved.entities.filter(entity => entity.kind === 'dimension' && entity.mode === 'arc-length');
  assert.equal(dimensions.length, 2);
  assert.ok(dimensions.some(entity => entity.source.kind === 'arc' && entity.symbol === 'above' && entity.span.start === .25 && entity.span.end === .75));
  assert.ok(dimensions.some(entity => entity.source.kind === 'polyline-arc' && entity.symbol === 'none' && entity.span.start === .2 && entity.span.end === .8));
  await page.locator('#new-native').click();
  await page.locator('#file-input').setInputFiles(target);
  await page.getByTestId('entity-arc').waitFor();
  await page.locator('#save-native').click();
  await page.getByText('Drawing saved.', { exact: true }).waitFor();
  assert.deepEqual(JSON.parse(await readFile(target, 'utf8')), saved);
  console.log('PASS packaged ARC and polyline partial arc-length dimensions, v15 IPC save/reopen (OS save dialog stubbed)');
} finally {
  await app.close();
}
