import assert from "node:assert/strict";
import test from "node:test";
import { createDocument, History, validateDocument } from "../src/cad.ts";
import { dimensionFromPoints, dimensionLayout, radialDimensionFromSource, type DimensionStyle } from "../src/dimensions.ts";

const p = (x:number,y:number) => ({x,y});

test("coarse coordinates cannot silently distort linear annotation ink", () => {
  const history = new History();
  const annotation = dimensionFromPoints("aligned",p(1e16,0),p(1e16+10,0),p(1e16,5),1.5);
  assert.throws(() => history.execute({type:"add",entity:{...annotation,id:"dim",layerId:"0"}}),/coordinate precision/);
  assert.equal(history.document.entities.length,0);
  assert.equal(history.canUndo,false);
  const result = dimensionLayout(dimensionFromPoints("aligned",p(0,0),p(10,0),p(0,5),1.5));
  assert.equal(result.arrows.length,2);
  assert.equal(result.label.text,"10");
});

test("exact oblique alignment creates no spurious extensions and overflow is rejected", () => {
  const collinear = dimensionFromPoints("aligned",p(1000,1000),p(1003,1004),p(1006,1008),1);
  assert.deepEqual(dimensionLayout(collinear).extensions,[]);
  assert.deepEqual(dimensionLayout(collinear).dimensionLine,{kind:"segment",start:collinear.start,end:collinear.end});
  const start = p(1e308,0), end = p(1.1e308,0);
  assert.throws(() => dimensionLayout(dimensionFromPoints("aligned",start,end,p(-1e308,1e307),1e306)),/coordinate precision/);
  assert.equal(dimensionLayout(dimensionFromPoints("aligned",start,end,p(1e308,1e307),1e306)).dimensionLine.start.y,1e307);
});

test("strict current-version primitive trust cannot admit v11 sources in version 10", () => {
  const native = validateDocument({...createDocument(),entities:[{
    ...radialDimensionFromSource("diameter",{kind:"circle",center:p(0,0),radius:10},p(13,0),1),id:"dimension",layerId:"0",
  }]});
  const { solids: _solids, ...beforeSolids } = native;
  assert.throws(() => validateDocument({...beforeSolids,version:10}),/Unsupported field "source"/);
  const item = native.entities[0];
  assert.equal(item.kind,"dimension");
  const result = dimensionLayout(item);
  assert.equal(result.label.text,"⌀20");
  assert.ok(result.label.paths[0].commands.some(command => command.command === "bezierCurveTo"));
  assert.deepEqual(result.arrows.map(arrow=>arrow[0]),[p(10,0),p(-10,0)]);
});

test("degree-defined oblique axes do not turn normalized dot cancellation into extensions", () => {
  for (const [end,angle] of [[p(3,4),53.13010235415598],[p(10,10),45]] as const) {
    for (const placement of [p(0,0),end,p(end.x*2,end.y*2)]) {
      const shape: DimensionStyle = {...dimensionFromPoints("horizontal",p(0,0),end,placement,1),mode:"linear",angle};
      assert.deepEqual(dimensionLayout(shape).extensions,[]);
    }
    const moved: DimensionStyle = {...dimensionFromPoints("horizontal",p(0,0),end,p(5,7),1),mode:"linear",angle};
    assert.equal(dimensionLayout(moved).extensions.length,2);
  }
});
