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
  const seed = {format:'cad-studio',version:16,mirrorText:false,name:'Untitled drawing',units:'mm',activeLayerId:'0',layers:[{id:'0',name:'0',color:'#b5d9e8',visible:true,locked:false}],blocks:[],entities:[{id:'reference',layerId:'0',kind:'line',start:{x:0,y:0},end:{x:10,y:0}}]};
  await page.locator('#file-input').setInputFiles({name:'seed.cadstudio',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(seed))});
  await page.getByTestId('entity-reference').waitFor({ state: 'attached' });
  const command = async value => {
    await page.locator('#command-input').fill(value);
    await page.locator('#command-input').press('Enter');
  };
  const m40 = process.env.CAD_M40 === '1';
  const m41 = process.env.CAD_M41 === '1';
  const m42 = process.env.CAD_M42 === '1';
  const m43 = process.env.CAD_M43 === '1';
  const m44 = process.env.CAD_M44 === '1';
  const m45 = process.env.CAD_M45 === '1';
  const m46 = process.env.CAD_M46 === '1';
  const m47 = process.env.CAD_M47 === '1';
  const m48 = process.env.CAD_M48 === '1';
  const m49 = process.env.CAD_M49 === '1';
  const m50 = process.env.CAD_M50 === '1';
  const m51 = process.env.CAD_M51 === '1';
  const m52 = process.env.CAD_M52 === '1';
  const m53 = process.env.CAD_M53 === '1';
  const m54 = process.env.CAD_M54 === '1';
  const m55 = process.env.CAD_M55 === '1';
  const m56 = process.env.CAD_M56 === '1';
  const m57 = process.env.CAD_M57 === '1';
  const m58 = process.env.CAD_M58 === '1';
  const m59 = process.env.CAD_M59 === '1';
  if (m59) {
    await command('spline cv 2 1,0 1,1 0,1 weights 1 0.7071067811865476 1');
    await command('spline cv 1 -1,0 -1,2');
    await command('extend entity-1 end entity-2');
    await command('undo'); await command('redo');
    await command('spline cv 2 11,0 11,1 10,1 weights 1 0.7071067811865476 1');
    await command('spline cv 1 10.5,0 10.5,2');
    await command('spline cv 1 10.86602540378444,0 10.86602540378444,2');
    await command('trim entity-3 10.707106781186548,0.7071067811865476 entity-4 entity-5');
    await command('undo'); await command('redo');
  } else if (m58) {
    await command('spline cv 2 1,0 1,1 0,1 weights 1 0.7071067811865476 1');
    await command('line -1,0 -1,2');
    await command('extend entity-1 end entity-2');
    await command('undo'); await command('redo');
    await command('spline cv 2 11,0 11,1 10,1 weights 1 0.7071067811865476 1');
    await command('line 10.5,0 10.5,2');
    await command('line 10.86602540378444,0 10.86602540378444,2');
    await command('trim entity-3 10.707106781186548,0.7071067811865476 entity-4 entity-5');
  } else if (m57) {
    await command('ellipticalarc 0,0 40,0 20 0 90');
    await command('line -20,-1 -20,30');
    await command('extend entity-1 end entity-2');
    await command('undo'); await command('redo');
    await command('ellipticalarc 100,0 140,0 20 0 90');
    await command('line 120,0 120,30');
    await command('line 134.64101615137756,0 134.64101615137756,30');
    await command('trim entity-3 128.2842712474619,14.142135623730951 entity-4 entity-5');
  } else if (m56) {
    await command('ellipticalarc 0,0 40,0 20 0 90');
    await command('break entity-1 34.64101615137755,10 20,17.32050807568877');
    await command('undo');
    await command('redo');
  } else if (m55) {
    await command('spline cv 2 1,0 1,1 0,1 weights 1 0.7071067811865476 1');
    await command('line 0,1 -1,1');await command('join entity-1 entity-2');
    await command('ellipticalarc 20,0 24,0 2 0 90');await command('join entity-3 close');
  } else if (m54) {
    await command('spline cv 2 1,0 1,1 0,1 weights 1 0.7071067811865476 1');
    await command('break entity-1 0.9238795325112867,0.3826834323650898 0.3826834323650898,0.9238795325112867');
    await command('spline fit uniform 20,0 30,0');
    await command('break entity-3 23,0 27,0');
    assert.match(await page.locator('#status').innerText(),/fit data/i);
  } else if (m53) {
    await command('spline cv 3 periodic 0,0 3,0 3,2 0,2 knots 0 1 3 4 6 weights 1 2 1 0.5');
    await command('splinedit entity-1 cv-nonperiodic');
    await command('splinedit entity-1 cv-open 2.5');
    await command('undo');await command('redo');
  } else if (m52) {
    await command('spline cv 2 1,0 1,1 0,1 weights 1 0.7071067811865476 1');
    await command('convertpolyline entity-1 arc 10 replace tolerance 0.001');
    await command('undo');await page.locator('[data-entity-id="entity-1"][data-kind="spline"]').waitFor();
    await command('redo');await page.locator('[data-entity-id="entity-1"][data-kind="polyline"]').waitFor();
  } else if (m51) {
    await command('spline fit uniform 0,0 4,0 4,3 0,3');
    await command('splinedit entity-1 fit-kink 2');
    await command('splinedit entity-1 fit-close periodic');
    await command('splinedit entity-1 fit-tangent seam 1,0');
  } else if (m50) {
    await command('spline cv 2 1,0 1,1 0,1 weights 1 0.7071067811865476 1');
    await command('splinedit entity-1 refine 0.5');
    await command('splinedit entity-1 elevate 4');
  } else if (m49) {
    await command('spline cv 2 1,0 1,1 0,1 weights 1 0.7071067811865476 1');
    await command('spline fit uniform 0,0 1,0.1 2,0 3,-0.1 4,0 tolerance 0.2');
  } else if (m48) {
    await command('polyline mixed 0,0 width 2 6 line 10,0 width 8 10 line 10,10');
    await command('offset entity-1 through 5,-2 1 erase current');
  } else if (m47) {
    await command('polyline mixed 0,0 width 2 6 line 10,0 width 8 10 line 10,10');
    await command('offset entity-1 2 5,-3 1');
  } else if (m46) {
    await command('polyline mixed 0,0 width 2 6 line 10,0');
    await command('line 15,-5 15,5');
    await command('extend entity-1 end entity-2');
  } else if (m45) {
    await command('polyline mixed 0,0 width 2 6 line 10,0');
    await command('line 2,-5 2,5'); await command('line 8,-5 8,5');
    await command('trim entity-1 5,0 entity-2 entity-3');
  } else if (m44) {
    await command('polyline mixed 0,0 width 2 6 line 10,0');
    await command('polyline mixed 20,0 width 8 4 line 10,0');
    await command('join entity-1 entity-2');
  } else if (m43) {
    await command('polyline mixed 0,0 width 2 6 line 10,0');
    await command('break entity-1 2,0 8,0');
  } else if (m42) {
    await command('polyline mixed 5,0 width 2 4 arc angle 90 0,5');
  } else if (m41) {
    await command('polyline mixed 0,0 width 2 6 line 10,0 line 10,10');
  } else if (m40) {
    await command('line 0,0 10,0');
    await command('polyline mixed continue arc radius-angle 10 90 @1,0 line @1,0');
    await command('polyline mixed continue arc radius-angle 10 -270 @1,0');
  } else {
    await command('polyline mixed 10,0 arc center @-10,0 ccw @0,5');
    await command('arc continue @5,5');
    await command('polyline mixed 30,0 arc center-chord @-10,0 -14.142135623730951 cw');
  }
  if ((m40 || m41 || m42 || m43 || m44 || m45 || m46 || m47 || m48 || m49 || m50 || m51 || m52 || m53 || m54 || m55 || m56 || m57 || m58 || m59) && !process.env.CAD_SAVE_PATH) throw new Error('Set CAD_SAVE_PATH to an external native save path.');
  const target = resolve(process.env.CAD_SAVE_PATH || 'verification/m39-desktop-save.cadstudio');
  if ((m40 || m41 || m42 || m43 || m44 || m45 || m46 || m47 || m48 || m49 || m50 || m51 || m52 || m53 || m54 || m55 || m56 || m57 || m58 || m59) && (target === process.cwd() || target.startsWith(process.cwd() + '/'))) throw new Error('CAD_SAVE_PATH must be outside the checkout.');
  await app.evaluate(({ dialog }, target) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: target });
  }, target);
  await page.locator('#save-native').click();
  await page.getByText('Drawing saved.', { exact: true }).waitFor();
  const saved = JSON.parse(await readFile(target, 'utf8'));
  const expectedVersionText = process.env.CAD_EXPECT_NATIVE_VERSION ?? '20';
  if (!/^[1-9]\d*$/.test(expectedVersionText) || !Number.isSafeInteger(Number(expectedVersionText))) throw new Error('CAD_EXPECT_NATIVE_VERSION must be a positive safe integer.');
  assert.equal(saved.version, Number(expectedVersionText));
  const poly=saved.entities.filter(entity=>entity.kind==='polyline');assert.equal(poly.length,(m49 || m50 || m51 || m53 || m54 || m55 || m56 || m57 || m58 || m59) ? 0 : (m41 || m42 || m44 || m46 || m48 || m52) ? 1 : 2);
  if (m59) {
    const extended=saved.entities.find(e=>e.id==='entity-1');assert.equal(extended.kind,'spline');assert.equal(extended.degree,2);
    const endpoint=extended.controlPoints.at(-1);assert.ok(Math.abs(endpoint.x+1)<1e-8 && Math.abs(endpoint.y-1)<1e-8);
    const pieces=saved.entities.filter(e=>e.kind==='spline' && e.degree===2 && e.id!=='entity-1');assert.equal(pieces.length,2);
    const ends=pieces.flatMap(e=>[e.controlPoints[0],e.controlPoints.at(-1)]);
    assert.ok(ends.some(q=>Math.abs(q.x-10.5)<1e-8));assert.ok(ends.some(q=>Math.abs(q.x-10.86602540378444)<1e-8));
  } else if (m58) {
    const extended=saved.entities.find(e=>e.id==='entity-1');assert.equal(extended.kind,'spline');assert.equal(extended.degree,2);
    const endpoint=extended.controlPoints.at(-1);assert.ok(Math.abs(endpoint.x+1)<1e-8 && Math.abs(endpoint.y-1)<1e-8);
    const trimmed=saved.entities.filter(e=>e.kind==='spline' && e.id!=='entity-1');assert.equal(trimmed.length,2);assert.ok(trimmed.every(e=>e.degree===2));
  } else if (m57) {
    const ellipse = saved.entities.find(e => e.id === 'entity-1');
    assert.equal(ellipse.kind,'ellipse');
    assert.ok(Math.abs(ellipse.sweepParameter - 2*Math.PI/3) < 1e-9);
    const pieces=saved.entities.filter(e=>e.kind==='ellipse' && e.id!=='entity-1');
    assert.equal(pieces.length,2);
    assert.ok(Math.abs(pieces[0].sweepParameter-Math.PI/6)<1e-8);
    assert.ok(Math.abs(pieces[1].startParameter-Math.PI/3)<1e-8);
  } else if (m56) {
    const ellipses = saved.entities.filter(e => e.kind === 'ellipse');
    assert.equal(ellipses.length, 2);
    assert.equal(ellipses[0].id, 'entity-1');
    assert.ok(Math.abs(ellipses[0].startParameter) < 1e-9);
    assert.ok(Math.abs(ellipses[0].sweepParameter - Math.PI / 6) < 1e-9);
    assert.ok(Math.abs(ellipses[1].startParameter - Math.PI / 3) < 1e-9);
    assert.ok(Math.abs(ellipses[1].sweepParameter - Math.PI / 6) < 1e-9);
  } else if (m55) {
    const spline=saved.entities.find(e=>e.id==='entity-1'),ellipse=saved.entities.find(e=>e.id==='entity-3');assert.equal(spline.kind,'spline');assert.equal(spline.degree,2);assert.equal(ellipse.kind,'ellipse');assert.ok(Math.abs(ellipse.sweepParameter-2*Math.PI)<1e-10);
  } else if (m54) {
    const splines=saved.entities.filter(e=>e.kind==='spline');assert.equal(splines.length,4);assert.ok(splines.every(e=>e.fit===undefined));assert.equal(splines[0].id,'entity-1');assert.equal(splines[0].degree,2);assert.ok(splines[0].knots.length>0);
  } else if (m53) {
    const splines=saved.entities.filter(e=>e.kind==='spline');assert.equal(splines.length,1);assert.equal(splines[0].form,'open');assert.equal(splines[0].degree,3);assert.equal(splines[0].knots.at(-1),2.5);assert.equal(splines[0].fit,undefined);
  } else if (m52) {
    assert.equal(poly[0].id,'entity-1');assert.ok(poly[0].vertices.some(v=>v.bulge!==0));assert.equal(saved.entities.some(e=>e.kind==='spline'),false);
  } else if (m51) {
    const splines=saved.entities.filter(e=>e.kind==='spline');assert.equal(splines.length,1);assert.equal(splines[0].form,'periodic');assert.deepEqual(splines[0].fit.kinks,[1]);assert.deepEqual(splines[0].fit.seamTangent,{x:1,y:0});assert.equal(splines[0].fit.sites.length,4);
  } else if (m50) {
    const splines=saved.entities.filter(e=>e.kind==='spline');assert.equal(splines.length,1);assert.equal(splines[0].degree,4);assert.ok(splines[0].controlPoints.length>3);
  } else if (m49) {
    const splines=saved.entities.filter(e=>e.kind==='spline');assert.equal(splines.length,2);assert.equal(splines[0].degree,2);assert.deepEqual(splines[0].weights,[1,Math.SQRT1_2,1]);assert.equal(splines[1].fit.tolerance,.2);assert.equal(splines[1].fit.parameterization,'uniform');
  } else if (m48) {
    assert.equal(poly[0].id,'entity-2');assert.equal(poly[0].layerId,'0');assert.equal(poly[0].vertices.length,4);assert.ok(Math.abs(poly[0].vertices[1].bulge-(Math.SQRT2-1))<1e-10);assert.deepEqual(poly[0].vertices[1].width,{start:6,end:8});
  } else if (m47) {
    const out=poly.find(e=>e.id==='entity-2'),source=poly.find(e=>e.id==='entity-1');assert.ok(out&&source);
    assert.equal(out.vertices.length,4);assert.ok(Math.abs(out.vertices[1].bulge-(Math.SQRT2-1))<1e-10);assert.deepEqual(out.vertices[1].width,{start:6,end:8});
  } else if (m46) {
    assert.deepEqual(poly[0].vertices[0].width,{start:2,end:8});
    assert.deepEqual(poly[0].vertices[1].point,{x:15,y:0});
  } else if (m45) {
    assert.ok(Math.abs(poly[0].vertices[0].width.end-2.8)<1e-10);
    assert.ok(Math.abs(poly[1].vertices[0].width.start-5.2)<1e-10);
  } else if (m44) {
    assert.deepEqual(poly[0].vertices[0].width,{start:2,end:6});
    assert.deepEqual(poly[0].vertices[1].width,{start:4,end:8});
  } else if (m43) {
    assert.equal(poly.length,2);
    assert.ok(Math.abs(poly[0].vertices[0].width.end-2.8)<1e-10);
    assert.ok(Math.abs(poly[1].vertices[0].width.start-5.2)<1e-10);
  } else if (m42) {
    assert.deepEqual(poly[0].vertices[0].width, {start:2,end:4});
    assert.ok(Math.abs(poly[0].vertices[0].bulge-(Math.SQRT2-1))<1e-10);
  } else if (m41) {
    assert.deepEqual(poly[0].vertices[0].width, {start:2,end:6});
    assert.deepEqual(poly[0].vertices[1].width, {start:6,end:6});
  } else {
  assert.ok(!poly[0].closed && Math.abs(poly[0].vertices[0].bulge-(Math.SQRT2-1))<1e-10);
  assert.ok(!poly[1].closed && Math.abs(poly[1].vertices[0].bulge+(1+Math.SQRT2))<1e-10);
  if (m40) {
    assert.deepEqual(poly[0].vertices[0].point, {x:10,y:0});
    assert.deepEqual(poly[1].vertices[0].point, poly[0].vertices.at(-1).point);
  } else {
    const arc=saved.entities.find(entity=>entity.kind==='arc');assert.ok(Math.abs(arc.center.x)<1e-10 && Math.abs(arc.center.y-15)<1e-10);
  }
  }
  await page.locator('#new-native').click();
  await page.locator('#file-input').setInputFiles(target);
  await page.getByTestId('entity-reference').waitFor({ state: 'attached' });
  await command('line continue 4');
  assert.match(await page.locator('#status').innerText(),/draw|source|continu/i);
  await page.locator('#save-native').click();
  await page.getByText('Drawing saved.', { exact: true }).waitFor();
  assert.deepEqual(JSON.parse(await readFile(target, 'utf8')), saved);
  console.log(`PASS packaged ${m59 ? 'spline-pair Trim and Extend' : m58 ? 'rational spline Trim and Extend' : m57 ? 'elliptical arc Trim and Extend' : m56 ? 'elliptical arc Break' : m55 ? 'mixed spline Join and ellipse Close' : m54 ? 'rational and fit spline Break' : m53 ? 'raw control spline form edit' : m52 ? 'converted rational spline' : m51 ? 'kinked periodic fit spline' : m50 ? 'refined and elevated spline' : m49 ? 'rational and fit spline' : m48 ? 'Through erase/current-layer Offset' : m47 ? 'multi-mode width Offset' : m46 ? 'width-preserving Extend' : m45 ? 'width-preserving Trim' : m44 ? 'width-preserving Join' : m43 ? 'width-preserving Break' : m42 ? 'curved taper' : m41 ? 'tapered widths' : m40 ? 'radius-angle endpoint reuse' : 'centered ray/chord polylines'} and session reset, native IPC save/reopen (OS save dialog stubbed)`);
} finally {
  await app.close();
}
