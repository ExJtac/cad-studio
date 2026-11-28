import assert from "node:assert/strict";
import test from "node:test";
import { angleComponents } from "../src/angles.ts";
import { pickProjectedSegment } from "../src/curve-projection.ts";
import { dimensionLayout, radialDimensionFromSource } from "../src/dimensions.ts";
import { polylineSegments } from "../src/polyline.ts";
import type { RadialSource } from "../src/radial-source.ts";

const point = (x: number, y: number) => ({ x, y });

test("boundary placements omit continuations while a distinguishable off-span placement extends", () => {
  for (const center of [point(0,0), point(1000,-2000)]) {
    const source: RadialSource = {kind:"arc",center,radius:10,startAngle:0,signedSweepAngle:17};
    const at = (degrees: number, radius: number) => {
      const direction = angleComponents(degrees);
      return point(center.x+direction.x*radius,center.y+direction.y*radius);
    };
    for (const radius of [10,20]) {
      const onEndpoint = radialDimensionFromSource("radius",source,at(17,radius),1);
      assert.equal(dimensionLayout(onEndpoint).arcExtensions.length,0);
    }
    const outside = radialDimensionFromSource("radius",source,at(17.0001,20),1);
    const [extension] = dimensionLayout(outside).arcExtensions;
    assert.ok(extension);
    assert.ok(Math.abs(extension.sweepAngle-0.0001)<1e-10);
  }
});

test("finite polyline picks resolve the actual edge kind and reject a competing endpoint", () => {
  const polyline = {kind:"polyline",closed:false,vertices:[
    {point:point(0,0),bulge:1},
    {point:point(10,0),bulge:0},
    {point:point(20,0),bulge:0},
  ]} as const;
  const segments = polylineSegments(polyline);
  assert.equal(segments[pickProjectedSegment(segments,point(5,-5))].kind,"arc");
  assert.throws(() => pickProjectedSegment(segments,point(10,0)),/ambiguous/);
  assert.equal(segments[pickProjectedSegment(segments,point(15,0))].kind,"line");
});

test("an exactly consumed extension gap leaves measurement intact and a real remainder is rendered", () => {
  const source: RadialSource = {kind:"arc",center:point(0,0),radius:10,startAngle:0,signedSweepAngle:180};
  const direction = angleComponents(288);
  const placement = point(direction.x*20,direction.y*20);
  const fullGap = 10*72*Math.PI/180;
  const consumed = radialDimensionFromSource("radius",source,placement,1,{enabled:true,gap:fullGap});
  assert.equal(dimensionLayout(consumed).measurement,10);
  assert.deepEqual(dimensionLayout(consumed).arcExtensions,[]);

  const remainder = 0.0001;
  const partial = radialDimensionFromSource("radius",source,placement,1,{enabled:true,gap:fullGap-remainder});
  const [extension] = dimensionLayout(partial).arcExtensions;
  assert.ok(extension);
  assert.ok(Math.abs(extension.sweepAngle*Math.PI*extension.radius/180-remainder)<1e-12);
});
