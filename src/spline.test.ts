import assert from "node:assert/strict";
import test from "node:test";
import { History } from "./cad.ts";
import { readDxf, writeDxf } from "./dxf.ts";
import { checkSplineFit, createFitSpline } from "./spline-fit.ts";
import { createControlSpline, splineJet, splinePoint, svgSplinePath } from "./spline.ts";

test("original wide knots and common large weights do not overflow a finite evaluated spline", () => {
  const shape = createControlSpline([{ x: 1e308, y: 0 }, { x: 0, y: 1 }], 1, {
    knots: [-1e308, -1e308, 1e308, 1e308], weights: [2, 2],
  });
  assert.deepEqual(splinePoint(shape, 0), { x: 5e307, y: 0.5 });
});

test("knot jumps keep both one-sided positions and project as separate strokes", () => {
  const shape = createControlSpline([{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 3, y: 0 }, { x: 4, y: 0 }], 1, {
    knots: [0, 0, 0.5, 0.5, 1, 1],
  });
  assert.deepEqual(splinePoint(shape, 0.5, "left"), { x: 1, y: 0 });
  assert.deepEqual(splinePoint(shape, 0.5), { x: 3, y: 0 });
  assert.equal(svgSplinePath(shape, point => point, 0.02), "M 0 0 L 1 0 M 3 0 L 4 0");
});

test("original knot derivatives retain local directions after large translation", () => {
  const control = [{ x: 0, y: 0 }, { x: 2, y: 3 }, { x: 8, y: -2 }, { x: 10, y: 1 }];
  const options = { weights: [1, 2, 3, 4] };
  const nominal = splineJet(createControlSpline(control, 3, options), 0.625);
  const shifted = splineJet(createControlSpline(control.map(p => ({ ...p, x: p.x + 1e16 })), 3, options), 0.625);
  assert.deepEqual(shifted.first, nominal.first);
  assert.deepEqual(shifted.second, nominal.second);
});

test("a nonperiodic closed fit requires its shared endpoint even with positive fit tolerance", () => {
  const points = [{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 1, y: 3 }];
  const spline = createFitSpline({ points, parameterization: "uniform", tolerance: 2 }, "closed");
  assert.doesNotThrow(() => checkSplineFit(spline));
  const changed = { ...spline, controlPoints: spline.controlPoints.map(p => ({ ...p, y: p.y + 1 })) };
  assert.throws(() => checkSplineFit(changed), /authored fit/);
});

test("DXF spline controls stay in world XY under either planar normal orientation", () => {
  const history = new History();
  const spline = createControlSpline([{ x: 1, y: 0 }, { x: 4, y: 2 }, { x: 8, y: 0 }], 2);
  history.execute({ type: "add", entity: { ...spline, id: "spline", layerId: "0", exchange: { fitPoints: [], normalZ: -1 } } });
  const generated = writeDxf(history.document).source;
  const received = readDxf(generated);
  const entity = received.document.entities[0];
  assert.ok(entity?.kind === "spline");
  assert.deepEqual(entity.controlPoints, spline.controlPoints);
  assert.equal(entity.exchange?.normalZ, -1);
  const tilted = readDxf(generated.replace(/210\n0\n220\n0\n230\n-1\n/, "210\n1\n220\n0\n230\n0\n"));
  assert.equal(tilted.document.entities.length, 0);
  assert.ok(tilted.warnings.some(warning => /Nonplanar SPLINE normal/.test(warning)));
});

test("an unrepresentable periodic DXF extension omits only that native spline", () => {
  const history = new History();
  const points = [{ x: 0, y: 0 }, { x: 3, y: 0 }, { x: 1, y: 2 }];
  const spline = createControlSpline(points, 2, { form: "periodic", knots: [-1e308, -1, 1, 1e308] });
  const ordinary = createControlSpline(points, 2, { form: "periodic" });
  history.execute({ type: "add-many", entities: [
    { ...spline, id: "native-only", layerId: "0" },
    { ...ordinary, id: "exchangeable", layerId: "0" },
  ] });
  const exported = writeDxf(history.document);
  assert.ok(exported.warnings.some(warning => /extension knots/.test(warning)));
  assert.equal(history.document.entities.length, 2);
  assert.equal(readDxf(exported.source).document.entities.length, 1);
});
