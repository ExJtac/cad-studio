import { test } from 'node:test';
import assert from 'node:assert/strict';
import { History, parseDocument, serializeDocument } from './cad.ts';
import { createControlSpline, splineDomain, splinePoint } from './spline.ts';
import { createFitSpline } from './spline-fit.ts';
const p = (x: number, y: number) => ({ x, y });
const quarter = () => createControlSpline([p(1, 0), p(1, 1), p(0, 1)], 2, { weights: [1, Math.SQRT1_2, 1] });
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-10, `${a} != ${b}`);
const sameLocus = (a: ReturnType<typeof quarter>, b: ReturnType<typeof quarter>) => { const [lo, hi] = splineDomain(a); for (const t of [0, .1, .25, .5, .75, .9, 1]) {
    const u = lo + (hi - lo) * t, x = splinePoint(a, u), y = splinePoint(b, u);
    near(x.x, y.x);
    near(x.y, y.y);
} };
test('exact refinement and elevation preserve rational geometry and History', () => {
    const h = new History();
    h.execute({ type: 'add', entity: { ...quarter(), id: 's', layerId: '0' } });
    const before = h.document, source = h.document.entities[0];
    assert.equal(source.kind, 'spline');
    for (const op of [{ kind: 'insert-knot', parameter: .4 }, { kind: 'elevate', degree: 4 }] as const) {
        assert.equal(h.editSpline('s', op).changed, true);
        const edited = h.document.entities[0];
        assert.equal(edited.kind, 'spline');
        if (edited.kind === 'spline' && source.kind === 'spline')
            sameLocus(source, edited);
        assert.deepEqual(parseDocument(serializeDocument(h.document)), h.document);
    }
    h.undo();
    h.undo();
    assert.deepEqual(h.document, before);
    h.redo();
    h.redo();
    assert.equal(h.document.entities[0].kind, 'spline');
});
test('CV add, delete, move and weight edits preserve identity and reject invalid atomically', () => {
    const h = new History();
    h.execute({ type: 'add', entity: { ...quarter(), id: 's', layerId: '0' } });
    h.execute({ type: 'rename', name: 'changed' });
    h.undo();
    const before = h.document, revision = h.revision;
    assert.throws(() => h.editSpline('s', { kind: 'weight', index: 2, weight: 0 }));
    assert.equal(h.document, before);
    assert.equal(h.revision, revision);
    assert.equal(h.canRedo, true);
    for (const op of [{ kind: 'add-control', after: 1, point: p(1.2, .2) }, { kind: 'move-control', index: 2, point: p(1.1, .3) }, { kind: 'weight', index: 2, weight: 2 }, { kind: 'delete-control', index: 2 }] as const)
        assert.equal(h.editSpline('s', op).changed, true);
    const s = h.document.entities[0];
    assert.equal(s.id, 's');
    assert.equal(s.layerId, '0');
    for (let i = 0; i < 4; i++)
        h.undo();
    assert.deepEqual(h.document, before);
});
test('purge retains resolved fit geometry; shape edit drops fit facts and Undo restores them', () => {
    const fit = createFitSpline({ points: [p(0, 0), p(1, 1), p(2, 0), p(3, 1)], parameterization: 'uniform', tolerance: 0 });
    const h = new History();
    h.execute({ type: 'add', entity: { ...fit, id: 's', layerId: '0' } });
    const original = h.document;
    const purged = h.editSpline('s', { kind: 'purge-fit' });
    assert.equal(purged.removedFitData, true);
    const s = h.document.entities[0];
    assert.ok(s.kind === 'spline' && !s.fit);
    if (s.kind === 'spline')
        sameLocus(fit, s);
    h.undo();
    assert.deepEqual(h.document, original);
    assert.equal(h.editSpline('s', { kind: 'move-control', index: 2, point: p(1, 2) }).removedFitData, true);
    assert.ok(h.document.entities[0].kind === 'spline' && !h.document.entities[0].fit);
    h.undo();
    assert.deepEqual(h.document, original);
});
test('reverse preserves locus in reversed parameter order including periodic seam', () => {
    for (const shape of [quarter(), createControlSpline([p(0, 0), p(3, 0), p(3, 2), p(0, 2)], 3, { form: 'periodic', knots: [0, 1, 3, 4, 6], weights: [1, 2, 1, .5] })]) {
        const h = new History();
        h.execute({ type: 'add', entity: { ...shape, id: 's', layerId: '0' } });
        const before = h.document;
        assert.equal(h.editSpline('s', { kind: 'reverse' }).changed, true);
        const reversed = h.document.entities[0];
        assert.equal(reversed.kind, 'spline');
        if (reversed.kind !== 'spline')
            throw Error('expected spline');
        const [a, b] = splineDomain(shape), [c, d] = splineDomain(reversed);
        for (const t of [0, .1, .25, .5, .75, .9, 1]) {
            const x = splinePoint(shape, a + (b - a) * t), y = splinePoint(reversed, d - (d - c) * t);
            near(x.x, y.x);
            near(x.y, y.y);
        }
        h.undo();
        assert.deepEqual(h.document, before);
    }
});
test('no-op and blocked layers preserve redo and accepted spline', () => {
    for (const blocked of ['locked', 'hidden'] as const) {
        const history = new History();
        history.execute({ type: 'add', entity: { ...quarter(), id: 's', layerId: '0' } });
        history.execute({ type: 'rename', name: 'changed' });
        history.undo();
        const before = history.document, revision = history.revision;
        assert.equal(history.editSpline('s', { kind: 'weight', index: 1, weight: 1 }).changed, false);
        assert.equal(history.document, before);
        assert.equal(history.revision, revision);
        assert.equal(history.canRedo, true);
        history.execute({ type: 'put-layer', layer: { id: '0', name: '0', color: '#b5d9e8', visible: blocked !== 'hidden', locked: blocked === 'locked' } });
        const locked = history.document;
        assert.throws(() => history.editSpline('s', { kind: 'weight', index: 1, weight: 2 }));
        assert.equal(history.document, locked);
    }
});
test('closed nonperiodic reversal preserves seam and reversed points', () => {
    const spline = createControlSpline([p(0, 0), p(2, 2), p(4, 0), p(2, -2), p(0, 0)], 2, { form: 'closed' });
    const history = new History();
    history.execute({ type: 'add', entity: { ...spline, id: 's', layerId: '0' } });
    const original = history.document;
    history.editSpline('s', { kind: 'reverse' });
    const reversed = history.document.entities[0];
    assert.equal(reversed.kind, 'spline');
    if (reversed.kind !== 'spline')
        throw new Error('Expected spline');
    const [a, b] = splineDomain(spline), [c, d] = splineDomain(reversed);
    for (const t of [0, .2, .5, .8, 1]) {
        const x = splinePoint(spline, a + (b - a) * t), y = splinePoint(reversed, d - (d - c) * t);
        near(x.x, y.x);
        near(x.y, y.y);
    }
    history.undo();
    assert.deepEqual(history.document, original);
});
test('shape edit drops imported fit evidence while retaining independent exchange facts', () => {
    const history = new History();
    const source = quarter();
    history.execute({ type: 'add', entity: { ...source, id: 's', layerId: '0', exchange: {
                fitPoints: [p(1, 0), p(0, 1)], fitTolerance: .1, normalZ: -1,
                knotTolerance: .002, controlTolerance: .003,
            } } });
    const original = history.document;
    const result = history.editSpline('s', { kind: 'weight', index: 2, weight: 2 });
    assert.equal(result.removedFitData, true);
    const edited = history.document.entities[0];
    assert.equal(edited.kind, 'spline');
    if (edited.kind !== 'spline')
        throw new Error('Expected spline');
    assert.deepEqual(edited.exchange, { fitPoints: [], normalZ: -1, knotTolerance: .002, controlTolerance: .003 });
    history.undo();
    assert.deepEqual(history.document, original);
});
test('reverse preserves explicit closed imported fit seam and exchange provenance', async () => {
    const { readDxf, writeDxf } = await import('./dxf.ts');
    const shape = createControlSpline([p(0, 0), p(2, 2), p(4, 0), p(2, -2), p(0, 0)], 2, { form: 'closed', knots: [0, 0, 0, .25, .75, 1, 1, 1] });
    const points = [p(0, 0), p(1, .25), p(1.5, 1), p(0, 0)];
    const exchange = { fitPoints: points, normalZ: -1 as const, fitTolerance: .1,
        startTangent: p(1, 0), endTangent: p(0, -1) };
    const history = new History();
    history.execute({ type: 'add', entity: { ...shape, id: 's', layerId: '0', exchange } });
    const before = history.document;
    history.editSpline('s', { kind: 'reverse' });
    const reverse = history.document.entities[0];
    assert.equal(reverse.kind, 'spline');
    if (reverse.kind !== 'spline')
        throw new Error('Expected spline');
    assert.deepEqual(reverse.exchange?.fitPoints, [...points].reverse());
    assert.deepEqual(reverse.exchange?.startTangent, p(0, 1));
    assert.deepEqual(reverse.exchange?.endTangent, p(-1, 0));
    assert.equal(reverse.exchange?.normalZ, -1);
    const round = readDxf(writeDxf(history.document).source).document.entities[0];
    assert.equal(round.kind, 'spline');
    if (round.kind !== 'spline')
        throw new Error('Expected spline');
    assert.deepEqual(round.exchange?.fitPoints, [...points].reverse());
    history.editSpline('s', { kind: 'reverse' });
    assert.deepEqual(history.document, before);
});
test('default Add and Delete use a useful knot without changing existing frame facts', () => {
    const history = new History();
    const original = quarter();
    history.execute({ type: 'add', entity: { ...original, id: 's', layerId: '0' } });
    history.editSpline('s', { kind: 'add-control', after: 1, point: p(1.2, .2) });
    const added = history.document.entities[0];
    assert.equal(added.kind, 'spline');
    if (added.kind !== 'spline')
        throw new Error('Expected spline');
    assert.deepEqual(added.knots, [0, 0, 0, .25, 1, 1, 1]);
    assert.deepEqual(added.controlPoints.filter((_, index) => index !== 1), original.controlPoints);
    assert.deepEqual(added.weights.filter((_, index) => index !== 1), original.weights);
    history.editSpline('s', { kind: 'delete-control', index: 2 });
    const restored = history.document.entities[0];
    assert.equal(restored.kind, 'spline');
    if (restored.kind === 'spline')
        assert.deepEqual({ ...restored, id: undefined, layerId: undefined }, { ...original, id: undefined, layerId: undefined });
    history.editSpline('s', { kind: 'add-control', after: 1, point: p(1.2, .2), knot: .75 });
    const overridden = history.document.entities[0];
    assert.equal(overridden.kind, 'spline');
    if (overridden.kind === 'spline')
        assert.deepEqual(overridden.knots, [0, 0, 0, .75, 1, 1, 1]);
    history.editSpline('s', { kind: 'delete-control', index: 2, knotIndex: 4 });
    assert.deepEqual(history.document.entities[0], restored);
});
test('periodic Add after last control and invalid explicit override preserve session facts', () => {
    const shape = createControlSpline([p(0, 0), p(3, 0), p(3, 2), p(0, 2)], 3, { form: 'periodic', knots: [0, 1, 3, 4, 6], weights: [1, 2, 1, .5] });
    const history = new History();
    history.execute({ type: 'add', entity: { ...shape, id: 's', layerId: '0' } });
    const before = history.document;
    assert.throws(() => history.editSpline('s', { kind: 'add-control', after: 4, point: p(-1, 1), knot: 100 }));
    assert.equal(history.document, before);
    assert.equal(history.editSpline('s', { kind: 'add-control', after: 4, point: p(-1, 1) }).changed, true);
    const added = history.document.entities[0];
    assert.equal(added.kind, 'spline');
    if (added.kind === 'spline') {
        assert.equal(added.controlPoints.length, 5);
        assert.deepEqual(added.controlPoints[4], p(-1, 1));
        assert.equal(added.knots.length, 6);
    }
    history.undo();
    assert.deepEqual(history.document, before);
});
