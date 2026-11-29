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
  await command('line 0,0 10,0');
  await command('arc continue @5,-5');
  await command('line continue 4');
  const target = resolve('verification/m36-desktop-save.cadstudio');
  await app.evaluate(({ dialog }, target) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: target });
  }, target);
  await page.locator('#save-native').click();
  await page.getByText('Drawing saved.', { exact: true }).waitFor();
  const saved = JSON.parse(await readFile(target, 'utf8'));
  assert.equal(saved.version, 16);
  const arc=saved.entities.find(entity=>entity.kind==='arc');
  const line=saved.entities.filter(entity=>entity.kind==='line').at(-1);
  assert.ok(Math.abs(arc.center.x-10)<1e-10 && Math.abs(arc.center.y+5)<1e-10 && arc.sweepAngle===90);
  assert.deepEqual(line.start,{x:15,y:-5});assert.deepEqual(line.end,{x:15,y:-9});
  await page.locator('#new-native').click();
  await page.locator('#file-input').setInputFiles(target);
  await page.getByTestId('entity-reference').waitFor({ state: 'attached' });
  await command('line continue 4');
  assert.match(await page.locator('#status').innerText(),/draw|source|continu/i);
  await page.locator('#save-native').click();
  await page.getByText('Drawing saved.', { exact: true }).waitFor();
  assert.deepEqual(JSON.parse(await readFile(target, 'utf8')), saved);
  console.log('PASS packaged authored CW continuation and session reset, v16 IPC save/reopen (OS save dialog stubbed)');
} finally {
  await app.close();
}
