import assert from "node:assert/strict";
import test from "node:test";
import { History } from "./cad.ts";
import { joinGeometry } from "./join.ts";
import { nearestSplineStation } from "./spline-projection.ts";
import { readDxf, writeDxf } from "./dxf.ts";
import { planSplineEdit, replaceSplineFrame, splineEditNotice } from "./spline-edit.ts";
import { checkSplineFit, createFitSpline } from "./spline-fit.ts";
import { createControlSpline, splineDomain, splineJet, splinePoint, svgSplinePath } from "./spline.ts";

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

test("degree-25 rational refinement keeps exact unaffected controls and original knots", () => {
  const points = Array.from({length: 26}, (_, i) => ({ x: i / 25, y: (-1) ** i * (i + 1) / 25 }));
  const weights = points.map((_, i) => 1 + i / 10);
  const source = createControlSpline(points, 25, { weights });
  const result = planSplineEdit(source, { kind: "insert-knot", parameter: 0.375 }).spline;
  assert.equal(result.controlPoints.length, 27);
  assert.equal(result.controlPoints[0], points[0]);
  assert.equal(result.controlPoints.at(-1), points.at(-1));
  assert.equal(result.weights[0], weights[0]);
  assert.equal(result.weights.at(-1), weights.at(-1));
  assert.deepEqual(result.knots.filter(knot => knot !== 0.375), source.knots);
  for (const t of [0.125, 0.375, 0.5, 0.875]) {
    const before = splinePoint(source, t);
    const after = splinePoint(result, t);
    assert.ok(Math.hypot(after.x - before.x, after.y - before.y) < 1e-14);
  }
});

test("an unclamped rational spline elevates to degree 25 without replacing its outer knots", () => {
  const points = [{ x: 0, y: 0 }, { x: 4, y: 1 }, { x: 6, y: 5 }, { x: 7, y: -2 }, { x: 8, y: 0 }];
  const source = createControlSpline(points, 2, { knots: [-2, -1, 0, 1, 2, 3, 4, 5], weights: [1, 2, 0.5, 3, 1] });
  const elevated = planSplineEdit(source, { kind: "elevate", degree: 25 }).spline;
  assert.equal(elevated.degree, 25);
  assert.deepEqual(splineDomain(elevated), [0, 3]);
  assert.deepEqual(elevated.knots.filter(knot => knot < 0 || knot > 3), [-2, -1, 4, 5]);
  assert.equal(elevated.knots.filter(knot => knot === 1).length, 24);
  for (const t of [0, 0.25, 1, 1.5, 2, 2.75, 3]) {
    const before = splinePoint(source, t);
    const after = splinePoint(elevated, t);
    assert.ok(Math.hypot(after.x - before.x, after.y - before.y) < 1e-13);
  }
});

test("spline edit distinguishes a representable weighted refinement from a lost endpoint jet", () => {
  const points = [{ x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }];
  const ordinary = createControlSpline(points, 2, { weights: [1e-12, 1, 1e12] });
  const refined = planSplineEdit(ordinary, { kind: "insert-knot", parameter: 0.375 }).spline;
  assert.ok(Math.abs(refined.controlPoints[2].x - 1.666666666663889e-12) < 1e-26);
  const extreme = createControlSpline(points, 2, { weights: [1e-150, 1e150, 1e-150] });
  const history = new History();
  history.execute({ type: "add", entity: { ...extreme, id: "spline", layerId: "0" } });
  const document = history.document;
  for (const operation of [{ kind: "insert-knot", parameter: 0.375 }, { kind: "elevate", degree: 25 }] as const) {
    assert.throws(() => history.editSpline("spline", operation), /precision/);
    assert.equal(history.document, document);
  }
});

test("replacing a spline frame preserves independent DXF facts and removes stale fit channels", () => {
  const frame = createControlSpline([{ x: 0, y: 0 }, { x: 1, y: 1 }, { x: 3, y: 0 }], 2);
  const source = { ...frame, exchange: {
    normalZ: -1 as const, knotTolerance: 1e-8, controlTolerance: 1e-4, fitTolerance: 0.1,
    fitPoints: [{ x: 0, y: 0 }], startTangent: { x: 1, y: 0 },
  } };
  assert.equal(planSplineEdit(source, { kind: "weight", index: 2, weight: 1 }).spline, source);
  const modified = replaceSplineFrame(source, createControlSpline(frame.controlPoints, 2, { weights: [1, 2, 1] }));
  assert.deepEqual(modified.exchange, { normalZ: -1, knotTolerance: 1e-8, controlTolerance: 1e-4, fitPoints: [] });
});

test("reversal preserves explicit and compact imported spline fit seams", () => {
  const seam = { x: 0, y: 0 };
  const first = { x: 1, y: 0.25 };
  const second = { x: 1.5, y: 1 };
  const frame = createControlSpline([seam, { x: 2, y: 0 }, { x: 2, y: 2 }, seam], 2, { form: "closed" });
  for (const explicit of [false, true]) {
    const fitPoints = explicit ? [seam, first, second, seam] : [seam, first, second];
    const expected = explicit ? [seam, second, first, seam] : [seam, second, first];
    const history = new History();
    history.execute({ type: "add", entity: { ...frame, id: "spline", layerId: "0",
      exchange: { fitPoints, startTangent: { x: 2, y: 0 }, endTangent: { x: 1, y: 3 } },
    } });
    const before = history.document;
    assert.equal(history.editSpline("spline", { kind: "reverse" }).changed, true);
    const reversed = history.document.entities[0];
    assert.ok(reversed.kind === "spline");
    assert.deepEqual(reversed.exchange?.fitPoints, expected);
    assert.deepEqual(reversed.exchange?.startTangent, { x: -1, y: -3 });
    assert.deepEqual(reversed.exchange?.endTangent, { x: -2, y: 0 });
    assert.equal(history.editSpline("spline", { kind: "reverse" }).changed, true);
    assert.deepEqual(history.document, before);
  }
});

test("reversing and opening a fit retain the evaluated kink parameter rather than rederive it", () => {
  const points = [{ x: 0, y: 0 }, { x: 2, y: 4 }, { x: 9, y: 3 }, { x: 5, y: -2 }];
  const open = createFitSpline({ points, parameterization: "uniform", tolerance: 0, kinks: [1] });
  const reversed = planSplineEdit(open, { kind: "reverse" }).spline;
  const site = 1 - open.fit!.sites![1];
  assert.equal(reversed.fit!.sites![2], site);
  assert.deepEqual(splinePoint(reversed, site, "left"), points[1]);
  assert.deepEqual(splinePoint(reversed, site, "right"), points[1]);
  const closed = createFitSpline({ points, parameterization: "chord", tolerance: 0, kinks: [1] }, "periodic");
  const { sites: _sites, kinks: _kinks, ...legacyFit } = closed.fit!;
  const legacySource = createFitSpline(legacyFit, "periodic");
  const a = planSplineEdit({ ...legacySource, fit: legacyFit }, { kind: "reverse" }).spline;
  assert.equal(a.fit!.sites![1], 1 - legacySource.fit!.sites!.at(-1)!);
  assert.deepEqual(splinePoint(a, a.fit!.sites![1]), points.at(-1));
  const cut = planSplineEdit(closed, { kind: "open-fit" }).spline;
  assert.deepEqual(cut.fit!.sites, closed.fit!.sites);
  assert.deepEqual(splineDomain(cut), [0, closed.fit!.sites!.at(-1)!]);
});

test("inserting before a closed fit seam preserves it while deleting it clears its tangent", () => {
  const points = [{ x: 0, y: 0 }, { x: 3, y: 4 }, { x: 7, y: 2 }, { x: 5, y: -3 }];
  const seamTangent = { x: 0, y: 1 };
  const source = createFitSpline({ points, parameterization: "chord", tolerance: 0, seamTangent, kinks: [0, 2] }, "periodic");
  const extra = { x: 1, y: -3 };
  const inserted = planSplineEdit(source, { kind: "add-fit", index: 1, point: extra }).spline;
  assert.deepEqual(inserted.fit!.points, [...points, extra]);
  assert.deepEqual(inserted.fit!.seamTangent, seamTangent);
  assert.deepEqual(inserted.fit!.kinks, [0, 2]);
  const removed = planSplineEdit(inserted, { kind: "delete-fit", index: 1 }).spline;
  assert.deepEqual(removed.fit!.points, [...points.slice(1), extra]);
  assert.equal(removed.fit!.seamTangent, undefined);
  assert.deepEqual(removed.fit!.kinks, [1]);
  assert.match(splineEditNotice(inserted, removed)!, /closure tangent was cleared/);
  const opened = planSplineEdit(source, { kind: "open-fit" }).spline;
  assert.match(splineEditNotice(source, opened)!, /closure tangent was cleared.*Kink markers/);
  const closed = createFitSpline({ points, parameterization: "uniform", tolerance: 0, startTangent: seamTangent }, "closed");
  assert.match(splineEditNotice(closed, planSplineEdit(closed, { kind: "open-fit" }).spline)!, /Endpoint tangents were cleared/);


});

test("conversion distinguishes coincident sides of a full knot from a true disconnected source", () => {
  const start = { x: 0, y: 0 };
  const joint = { x: 1, y: 0 };
  const end = { x: 2, y: 1 };
  const knots = [0, 0, .5, .5, 1, 1];
  const joined = createControlSpline([start, joint, joint, end], 1, { knots });
  const converted = planSplineEdit(joined, { kind: "convert-fit" }).spline;
  assert.equal(converted.degree, 3);
  assert.ok(converted.fit!.points.some(point => point.x === joint.x && point.y === joint.y));
  const split = createControlSpline([start, joint, { x: 1, y: .5 }, end], 1, { knots });
  assert.throws(() => planSplineEdit(split, { kind: "convert-fit" }), /disconnected/);
});

test("tolerance thinning preserves closure speed from the original adjacent fit sites", () => {
  const points = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 6, y: 3 }, { x: 5, y: 6 }, { x: 2, y: 5 }, { x: 0, y: 4 }];
  const fit = { points, parameterization: "uniform" as const, seamTangent: { x: 1, y: 0 } };
  for (const form of ["closed", "periodic"] as const) {
    const full = createFitSpline({ ...fit, tolerance: 0 }, form);
    const thinned = createFitSpline({ ...fit, tolerance: 10 }, form);
    assert.ok(thinned.controlPoints.length < full.controlPoints.length);
    for (const jet of [splineJet(thinned, 0, "right").first, splineJet(thinned, 1, "left").first]) {
      assert.ok(Math.abs(jet.x - 6) < 1e-12 && Math.abs(jet.y) < 1e-12);
    }
  }
});

test("control-form rebuild retains original interior knot identity and both coincident endpoint weights", () => {
  const points = [{ x: 0, y: 0 }, { x: 1, y: 3 }, { x: 4, y: 2 }, { x: 5, y: -1 }, { x: 3, y: -3 }, { x: 0, y: 0 }];
  const weights = [1, 2, 3, 4, 5, 7];
  const spline = createControlSpline(points, 3, {
    form: "closed", weights, knots: [0, 0, 0, 0, .125, .875, 1, 1, 1, 1],
  });
  const periodic = planSplineEdit(spline, { kind: "periodic-control" }).spline;
  assert.equal(periodic.form, "periodic");
  assert.equal(periodic.degree, 3);
  assert.strictEqual(periodic.controlPoints, points);
  assert.strictEqual(periodic.weights, weights);
  assert.deepEqual(periodic.knots, [0, .125, .3125, .5, .6875, .875, 1]);
  assert.match(splineEditNotice(spline, periodic)!, /shape may have changed/);
});

test("single-span raw loop opens by the clamped Greville default or explicit domain cut", () => {
  const spline = createControlSpline([{ x: 0, y: 0 }, { x: 4, y: 5 }, { x: 6, y: -3 }, { x: 0, y: 0 }], 3, {
    form: "closed", knots: [1, 1, 1, 1, 7, 7, 7, 7], weights: [1, 2, 3, 4],
  });
  for (const [operation, end] of [[{ kind: "open-control" }, 5], [{ kind: "open-control", end: 3 }, 3]] as const) {
    const opened = planSplineEdit(spline, operation).spline;
    assert.deepEqual(splineDomain(opened), [1, end]);
    assert.equal(opened.degree, spline.degree);
    assert.equal(opened.form, "open");
    for (const u of [1, 2, 3]) {
      const a = splinePoint(spline, u), b = splinePoint(opened, u);
      assert.ok(Math.hypot(a.x - b.x, a.y - b.y) < 1e-13);
    }
  }
  assert.throws(() => planSplineEdit(spline, { kind: "open-control", end: 7 }), /interior original-domain/);
});

test("periodic clamping retains the full domain and imported closed-curve metadata", () => {
  const periodic = { ...createControlSpline([{ x: 0, y: 0 }, { x: 2, y: 3 }, { x: 7, y: -2 }, { x: 1, y: -4 }], 2, {
    form: "periodic", knots: [-2, -1, 0, 2, 3], weights: [1, 2, 4, 1],
  }), exchange: { fitPoints: [{ x: 0, y: 0 }], normalZ: -1 as const, knotTolerance: .001 } };
  const closed = planSplineEdit(periodic, { kind: "nonperiodic-control" }).spline;
  assert.equal(closed.form, "closed");
  assert.equal(closed.degree, periodic.degree);
  assert.deepEqual(closed.knots, [-2, -2, -2, -1, 0, 2, 3, 3, 3]);
  assert.strictEqual(closed.exchange, periodic.exchange);
  for (const u of [-2, -1.5, 0, 2.5, 3]) {
    const a = splinePoint(periodic, u), b = splinePoint(closed, u);
    assert.ok(Math.hypot(a.x - b.x, a.y - b.y) < 1e-13);
  }
  const opened = planSplineEdit(periodic, { kind: "open-control" });
  assert.deepEqual(opened.spline.exchange, { fitPoints: [], normalZ: -1 });
  assert.equal(opened.removedFitData, true);
});

test("degree-25 compact periodic closure and prefix survive exact boundary insertion", () => {
  const points = Array.from({ length: 5 }, (_, i) => ({ x: Math.sin(3 * i) * 10, y: Math.cos(5 * i) * 10 }));
  const spline = createControlSpline(points, 25, {
    form: "periodic", knots: [0, .1, .25, .5, .8, 1], weights: [1, 1, 2, 7, .5],
  });
  const clamped = planSplineEdit(spline, { kind: "nonperiodic-control" }).spline;
  const open = planSplineEdit(spline, { kind: "open-control" }).spline;
  assert.deepEqual(splineDomain(clamped), [0, 1]);
  assert.deepEqual(splineDomain(open), [0, .8]);
  for (const target of [clamped, open]) {
    assert.equal(target.degree, 25);
    assert.ok(target.weights.every(weight => weight > 0));
    for (const parameter of [0, .1, .2, .6, .8]) {
      const p = splinePoint(target, parameter);
      const q = splinePoint(spline, parameter);
      assert.ok(Math.hypot(p.x - q.x, p.y - q.y) < 1e-12);
    }
  }
});

test("nearest rational station keeps a repeated stationary root and refuses a true tied endpoint", () => {
  const cubic = (values: readonly number[]) => createControlSpline(values.map(x => ({ x, y: 0 })), 3);
  const pick = { x: 0, y: 1 };
  const result = nearestSplineStation(cubic([-1, 2, -4, 8]), pick);
  assert.equal(result.parameter, 1 / 3);
  assert.equal(result.side, "interior");
  assert.ok(Math.abs(result.point.x) < 1e-45);
  assert.throws(() => nearestSplineStation(cubic([-3, 4, -4, 0]), pick), /equally near/);
});

test("Break rejects a caller-side History ABA during spline piece ID allocation", () => {
  const curve = createControlSpline([{ x: 0, y: 0 }, { x: 4, y: 0 }], 1);
  const history = new History();
  history.execute({ type: "add", entity: { ...curve, id: "curve", layerId: "0" } });
  const original = history.document;
  assert.throws(() => history.breakEntity("curve", { x: 2, y: 1 }, undefined, () => {
    history.execute({ type: "add", entity: { kind: "line", id: "external", layerId: "0", start: { x: 0, y: 2 }, end: { x: 1, y: 2 } } });
    history.undo();
    return "split";
  }), /drawing changed/);
  assert.strictEqual(history.document, original);
  assert.equal(history.redo(), true);
  assert.deepEqual(history.document.entities.map(entity => entity.id), ["curve", "external"]);
});

test("Break refuses a finite gap erased by native parameter rounding", () => {
  const curve = createControlSpline([{ x: 0, y: 0 }, { x: 1e16, y: 0 }], 1);
  const history = new History();
  history.execute({ type: "add", entity: { ...curve, id: "curve", layerId: "0" } });
  const old = history.document;
  const x = 7000000000000009;
  assert.throws(() => history.breakEntity("curve", { x, y: 1 }, { x: x + 1, y: 2 },
    () => assert.fail("an unrepresentable gap must not allocate")), /knot precision/);
  assert.strictEqual(history.document, old);
  const result = history.breakEntity("curve", { x, y: 1 }, { x: x + 3, y: 2 }, () => "second");
  assert.equal(result.changed, true);
  assert.equal(result.pieceIds.length, 2);
  assert.ok(result.projectedPoints[0].x < result.projectedPoints[1].x);
});

test("mixed Join does not snap away a representable gap at an exact conic cardinal", () => {
  const arc = { id: "arc", layerId: "0", kind: "arc" as const, center: { x: 0, y: 0 },
    radius: 1, startAngle: 0, sweepAngle: 90 };
  const makeSpline = (x: number) => ({ ...createControlSpline([{ x: 2, y: 0 }, { x, y: 0 }], 1), id: "s", layerId: "0" });
  assert.deepEqual(joinGeometry(makeSpline(1 + 2 ** -50), [arc]).consumedIds, []);
  const joined = joinGeometry(makeSpline(1), [arc]);
  assert.deepEqual(joined.consumedIds, ["arc"]);
  assert.equal(joined.shape.kind, "spline");
});
