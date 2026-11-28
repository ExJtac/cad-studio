import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument } from 'pdf-lib';
import { History, createDocument } from '../src/cad.ts';
import { plotSvg, plotPdf } from '../src/plot.ts';

test('100 mm line plots at independent physical scales', async () => {
  const h = new History(createDocument('Scale', 'mm'));
  h.execute({type:'add',entity:{id:'l',layerId:'0',kind:'line',start:{x:0,y:0},end:{x:100,y:0}}});
  for (const [denominator, length] of [[1,100],[2,50]]) {
    const svg = plotSvg(h.document, denominator);
    assert.match(svg, new RegExp(`width="${length+20}mm" height="20mm"`));
    const points = svg.match(/<polyline points="([\d.]+),([\d.]+) ([\d.]+),([\d.]+)"/);
    assert.ok(points);
    assert.equal(Number(points[3]) - Number(points[1]), length);
    const pdf = await PDFDocument.load(await plotPdf(h.document, denominator));
    const page = pdf.getPage(0);
    assert.ok(Math.abs(page.getWidth() / 72 * 25.4 - (length+20)) < 1e-8);
    assert.ok(Math.abs(page.getHeight() / 72 * 25.4 - 20) < 1e-8);
  }
});

test('physical unit reinterpretation affects plotted size', () => {
  const h = new History(createDocument('Units','mm'));
  h.execute({type:'add',entity:{id:'l',layerId:'0',kind:'line',start:{x:0,y:0},end:{x:1,y:0}}});
  assert.match(plotSvg(h.document,1), /width="21mm"/);
  h.execute({type:'set-units',units:'in'});
  assert.match(plotSvg(h.document,1), /width="45\.4mm"/);
});

test('unrepresentable span is rejected instead of producing invalid output', async () => {
  const h = new History();
  h.execute({type:'add',entity:{id:'p',layerId:'0',kind:'polyline',closed:false,vertices:[{x:-1e308,y:0},{x:1e308,y:1}].map(point=>({point,bulge:0}))}});
  assert.throws(() => plotSvg(h.document,1), /numeric range/);
  await assert.rejects(plotPdf(h.document,1), /numeric range/);
});
