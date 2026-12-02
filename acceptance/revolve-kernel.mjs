import { _electron as electron } from 'playwright';
import { launchBrowser } from './browser-launch.mjs';
import assert from 'node:assert/strict';

// Tests the staged proof page in either a real browser or the packaged test-only Electron harness.
const desktop = process.env.CAD_REVOLVE_DESKTOP_PATH;
let browser, app, page;
if (desktop) {
  app = await electron.launch({ executablePath: desktop, timeout: 30000 });
  page = await app.firstWindow();
} else {
  if (!process.env.CAD_REVOLVE_URL) throw new Error('Set CAD_REVOLVE_URL to the staged proof page.');
  browser = await launchBrowser();
  page = await browser.newPage();
  await page.goto(process.env.CAD_REVOLVE_URL);
}
try {
  page.setDefaultTimeout(30000);
  await page.waitForFunction(() => !!window.revolveProof);
  const errors = [];
  page.on('pageerror', error => errors.push(String(error)));
  for (const [name, value] of Object.entries({innerRadius:5, outerRadius:10, height:20, angleDegrees:360})) {
    await page.locator(`input[name="${name}"]`).fill(String(value));
  }
  await page.getByRole('button', { name: 'Revolve' }).click();
  await page.getByRole('status').getByText('OCCT produced a valid solid.').waitFor();
  const uiRows = await page.locator('#measurements').evaluate(el => Object.fromEntries(Array.from(el.querySelectorAll('dt'), dt => [dt.textContent, dt.nextElementSibling.textContent])));
  const expectedVolume = await page.evaluate(() => new Intl.NumberFormat(undefined, {maximumSignificantDigits:12}).format(1500*Math.PI));
  assert.equal(uiRows['Volume (mm³)'], expectedVolume);
  assert.equal(uiRows['Axis midpoint'], 'Outside'); assert.equal(uiRows['Midwall probe'], 'Inside');
  assert.equal(uiRows.Solids, '1'); assert.equal(uiRows.Faces, '4');
  console.log('PASS manual form input and displayed canonical bushing measurements');
  async function run(input) {
    return page.evaluate(async input => {
      try { return { result: await window.revolveProof.revolve(input) }; }
      catch (e) { return { error: { name: e.name, message: e.message } }; }
    }, input);
  }
  const close = (actual, expected, label) => assert.ok(Number.isFinite(actual) && Math.abs(actual - expected) <= 1e-7 * Math.max(1, Math.abs(expected)), `${label}: ${actual} versus ${expected}`);
  for (const [r, R, h, angle] of [[5,10,20,360],[5,10,20,180],[5,10,20,90],[0.4,3.2,1.7,360],[0.4,3.2,1.7,180],[9,10,0.5,360]]) {
    const probes = [[0,0,h/2],[(r+R)/2,0.01,h/2],[R+1,0,h/2],[0,-(r+R)/2,h/2]];
    const { result, error } = await run({ innerRadius:r, outerRadius:R, height:h, angleDegrees:angle, probes });
    assert.ifError(error && new Error(JSON.stringify(error)));
    assert.equal(result.valid, true); assert.equal(result.solidCount, 1); assert.equal(result.shapeCount, 0);
    assert.equal(result.faceCount, angle === 360 ? 4 : 6);
    close(result.volume, Math.PI * (R*R-r*r) * h * angle / 360, 'volume');
    const theta = angle * Math.PI / 180;
    close(result.surfaceArea, theta * (R*R-r*r) + theta * (R+r)*h + (angle === 360 ? 0 : 2*(R-r)*h), 'surface area');
    const radialMean = 2*(R**3-r**3)/(3*(R*R-r*r));
    close(result.centerOfMass[0], radialMean * Math.sin(theta)/theta, 'centroid x');
    close(result.centerOfMass[1], radialMean * (1-Math.cos(theta))/theta, 'centroid y');
    close(result.centerOfMass[2], h/2, 'centroid z');
    assert.deepEqual(result.containsPoints, [false,true,false,angle===360]);
    console.log(`PASS ${angle} degree bushing r=${r}, R=${R}, h=${h}: valid solid, topology, analytic volume/centroid and bore probes`);
  }
  const bad = [
    [{innerRadius:0,outerRadius:5,height:10,angleDegrees:360}, 'RangeError'],
    [{innerRadius:5,outerRadius:5,height:10,angleDegrees:360}, 'RangeError'],
    [{innerRadius:6,outerRadius:5,height:10,angleDegrees:360}, 'RangeError'],
    [{innerRadius:2,outerRadius:5,height:0,angleDegrees:360}, 'RangeError'],
    [{innerRadius:2,outerRadius:5,height:10,angleDegrees:0}, 'RangeError'],
    [{innerRadius:2,outerRadius:5,height:10,angleDegrees:361}, 'RangeError'],
    [{innerRadius:'2',outerRadius:5,height:10,angleDegrees:360}, 'TypeError'],
    [{innerRadius:2,outerRadius:5,height:10}, 'TypeError'],
  ];
  for (const [input, name] of bad) {
    const { error } = await run(input); assert.equal(error?.name, name, JSON.stringify({input,error}));
  }
  const retry = await run({innerRadius:2,outerRadius:5,height:10,angleDegrees:360,probes:[[0,0,5],[3,0,5]]});
  assert.equal(retry.result?.valid, true); assert.equal(retry.result.shapeCount, 0); assert.deepEqual(retry.result.containsPoints,[false,true]);
  close(retry.result.volume, 210*Math.PI, 'retry volume');
  assert.deepEqual(errors, []);
  console.log('PASS invalid inputs reject and the same worker successfully retries');
} finally {
  await page.evaluate(() => window.revolveProof?.close()).catch(() => {});
  if (browser) await browser.close();
  if (app) await app.close();
}
