"""Independent Decimal offset loci through public History.

Original binary64 coordinates/bulges are converted exactly to Decimal. Parallel
line coordinates, concentric arc endpoints/midpoints, and sharp/round/chamfer
corners are constructed independently, without application geometry helpers.
This bounded verifier is not proof of complete topology or AutoCAD equivalence.
"""
from decimal import Decimal as D, localcontext
from pathlib import Path
import hashlib
import itertools
import json
import math
import os
import subprocess

ROOT = Path(__file__).resolve().parents[1]
SAMPLES = []
TARGETS = []


def point(x, y):
    return {'x': float(x), 'y': float(y)}


def dec(p):
    return D(p['x']), D(p['y'])


def length(x, y):
    return (x*x+y*y).sqrt()


def shape(points, bulges=None, widths=None, closed=False):
    vertices = []
    for i, p in enumerate(points):
        v = {'point': p, 'bulge': 0. if bulges is None else bulges[i]}
        if widths is not None and widths[i] is not None:
            v['width'] = {'start': widths[i][0], 'end': widths[i][1]}
        vertices.append(v)
    return {'kind': 'polyline', 'id': 'source', 'layerId': '0', 'closed': closed, 'vertices': vertices}


def circle(a, b, bulge):
    ax, ay = dec(a)
    bx, by = dec(b)
    q = D(bulge)
    dx, dy = bx-ax, by-ay
    factor = (1-q*q)/(4*q)
    return ((ax+bx)/2-dy*factor, (ay+by)/2+dx*factor,
            length(dx, dy)*(1+q*q)/(4*abs(q)))


def arc_middle(a, b, bulge):
    ax, ay = dec(a)
    bx, by = dec(b)
    q = D(bulge)
    return ((ax+bx)/2+(by-ay)*q/2, (ay+by)/2-(bx-ax)*q/2)


def add(label, source, distance, side, target, gap=0):
    SAMPLES.append({'id': label, 'shape': source, 'distance': distance, 'side': side, 'gapMode': gap})
    TARGETS.append(target)


def generate():
    for scale, direction, sign, width in itertools.product(
            [2.**-40, 1., 2.**40], [(10., 0.), (3., 4.)], [-1, 1], [False, True]):
        a, b = point(3*scale, -2*scale), point((3+direction[0])*scale, (-2+direction[1])*scale)
        ax, ay = dec(a)
        bx, by = dec(b)
        norm = length(bx-ax, by-ay)
        nx, ny = -(by-ay)/norm, (bx-ax)/norm
        distance = scale/4
        signed = D(distance)*sign
        source = shape([a, b], [0., 2.], [(scale/8, scale/4), (7., 9.)] if width else None)
        side = point((ax+bx)/2+nx*signed, (ay+by)/2+ny*signed)
        add(f'line_{len(SAMPLES)}', source, distance, side,
            {'kind': 'parallel-line', 'points': [(ax+nx*signed, ay+ny*signed), (bx+nx*signed, by+ny*signed)],
             'normal': (nx, ny), 'signed': signed, 'width': width})

    for scale, bulge, sign, width in itertools.product(
            [2.**-40, 1., 2.**40], [math.sqrt(2)-1, 1., 2., -2., 2.**-40, -2.**-80], [-1, 1], [False, True]):
        a, b = point(-5*scale, 0.), point(5*scale, 0.)
        cx, cy, radius = circle(a, b, bulge)
        distance = scale/4
        radial_delta = -D(distance)*sign*(1 if bulge > 0 else -1)
        factor = 1+radial_delta/radius
        mids = arc_middle(a, b, bulge)
        expected = [(cx+(x-cx)*factor, cy+(y-cy)*factor) for x, y in [dec(a), mids, dec(b)]]
        source = shape([a, b], [bulge, 2.], [(scale/8, scale/4), (7., 9.)] if width else None)
        side = point(mids[0], mids[1]+D(sign*distance/2))
        add(f'arc_{len(SAMPLES)}', source, distance, side,
            {'kind': 'parallel-arc', 'points': expected, 'circle': (cx, cy, radius),
             'radialDelta': radial_delta, 'width': width})

    # Rotate/reverse the complete source and desired result together. This tests
    # physical locus invariance without depending on implementation side flags.
    for scale, rotation, reverse, gap in itertools.product([2.**-30, 1., 2.**30], [0, 1], [False, True], [0, 1, 2]):
        def transform(x, y):
            x, y = D(x)*D(scale), D(y)*D(scale)
            return (-y, x) if rotation else (x, y)
        source_points = [point(*transform(x, y)) for x, y in [(0, 0), (10, 0), (10, 10)]]
        if reverse:
            source_points.reverse()
        distance = 2*scale
        a = 2*D(2).sqrt()-2
        corners = [(12, -2)] if gap == 0 else [(10, -2), (12, 0)] if gap == 1 else [(10+a, -2), (12, -a)]
        expected = [transform(x, y) for x, y in [(0, -2), *corners, (12, 10)]]
        bulges = [D(0)]*len(expected)
        if gap == 1:
            bulges[1] = D(2).sqrt()-1
        if reverse:
            expected.reverse()
            bulges = [-b for b in reversed(bulges[:-1])]+[D(0)]
        add(f'corner_{len(SAMPLES)}', shape(source_points), distance, point(*transform(5, -3)),
            {'kind': 'corner', 'points': expected, 'bulges': bulges, 'vertex': transform(10, 0), 'gap': gap}, gap)

    for side, distance, count in [(4., 1., 1), (4., 1.99999999, 1), (4., 2., 0), (4., 2.1, 0),
                                   (4e-8, 1e-8, 1), (4e8, 1e8, 1)]:
        source = shape([point(0, 0), point(side, 0), point(side, side), point(0, side)], closed=True)
        low, high = D(distance), D(side)-D(distance)
        add(f'square_{len(SAMPLES)}', source, distance, point(side/2, side/2),
            {'kind': 'square', 'count': count, 'low': low, 'high': high})


def hashes():
    paths = ['src/cad.ts', 'src/analytic.ts', 'src/polyline.ts', 'src/polyline-width.ts',
             'src/polyline-intersections.ts', 'src/path-slice.ts']
    paths += [str(p.relative_to(ROOT)) for p in (ROOT/'src').glob('*offset*.ts') if '.test.' not in p.name]
    return {p: hashlib.sha256((ROOT/p).read_bytes()).hexdigest() for p in sorted(set(paths))}


JS = r'''
import {readFileSync} from 'node:fs';
import {History,serializeDocument,parseDocument} from './src/cad.ts';
const samples=JSON.parse(readFileSync(0,'utf8'));
console.log(JSON.stringify(samples.map(s=>{
 const h=new History();let snapshot,revision,inputAccepted=false,allocated=0;
 try {
  h.execute({type:'add-many',entities:[s.shape]});inputAccepted=true;
  h.execute({type:'rename',name:'Redo witness'});h.undo();snapshot=h.document;revision=h.revision;
  const source=serializeDocument(snapshot);
  const result=h.offsetEntity('source',s.distance,s.side,()=>`offset${++allocated}`,s.gapMode);
  const output=h.document.entities.filter(e=>result.outputIds.includes(e.id));
  const serialized=serializeDocument(h.document),sameSource=JSON.stringify(h.document.entities.find(e=>e.id==='source'))===JSON.stringify(snapshot.entities[0]);
  const native=JSON.stringify(parseDocument(serialized))===JSON.stringify(h.document);
  const changed=result.changed,oneRevision=changed?h.revision===revision+1:h.revision===revision;
  const emptyUnchanged=changed?undefined:h.document===snapshot&&h.canRedo;
  let undo=true,redo=true;if(changed){h.undo();undo=serializeDocument(h.document)===source;h.redo();redo=serializeDocument(h.document)===serialized;}
  return {id:s.id,output,result,allocated,sameSource,native,oneRevision,emptyUnchanged,undo,redo};
 }catch(e){return {id:s.id,error:String(e),inputAccepted,allocated,unchanged:h.document===snapshot&&h.revision===revision&&h.canRedo};}
})));
'''


def near(got, expected, distance, label):
    assert abs(D(got)-expected) <= abs(D(distance))*D('2e-8')+D(math.ulp(got))*2, (label, got, str(expected))


def verify(sample, target, actual):
    assert 'error' not in actual, actual
    assert actual['sameSource'] and actual['native'] and actual['oneRevision'] and actual['undo'] and actual['redo'], actual
    expected_count = target.get('count', 1)
    assert len(actual['output']) == expected_count and actual['allocated'] == expected_count, actual
    if not expected_count:
        assert not actual['result']['changed'] and actual['emptyUnchanged'], actual
        return
    e = actual['output'][0]
    assert e['kind'] == 'polyline' and e['layerId'] == '0' and e['id'] == 'offset1', e
    vertices = e['vertices']
    if target['kind'] == 'square':
        assert e['closed'] and len(vertices) == 4, e
        expected = {(float(x), float(y)) for x in [target['low'], target['high']] for y in [target['low'], target['high']]}
        assert {(v['point']['x'], v['point']['y']) for v in vertices} == expected, e
        assert all(v['bulge'] == 0 for v in vertices), e
        return
    assert not e['closed'], e
    points = [dec(v['point']) for v in vertices]
    if target['kind'] == 'parallel-arc':
        assert len(vertices) == 2 and vertices[0]['bulge'] != 0, e
        b = sample['shape']['vertices'][0]['bulge']
        assert abs(vertices[0]['bulge']-b) <= abs(b)*2e-12, e
        points = [points[0], arc_middle(vertices[0]['point'], vertices[1]['point'], vertices[0]['bulge']), points[1]]
        cx, cy, r = target['circle']
        for x, y in points:
            achieved = length(x-cx, y-cy)-r
            assert abs(achieved-target['radialDelta']) <= D(sample['distance'])*D('2e-8'), ('radial offset', str(achieved), str(target['radialDelta']))
    elif target['kind'] == 'parallel-line':
        assert len(vertices) == 2 and vertices[0]['bulge'] == 0, e
        nx, ny = target['normal']
        for (x, y), v in zip(points, sample['shape']['vertices'], strict=True):
            ax, ay = dec(v['point'])
            achieved, tangent = (x-ax)*nx+(y-ay)*ny, (x-ax)*ny-(y-ay)*nx
            assert abs(achieved-target['signed']) <= D(sample['distance'])*D('2e-8'), ('parallel offset', str(achieved))
            assert abs(tangent) <= D(sample['distance'])*D('2e-8'), ('longitudinal drift', str(tangent))
    else:
        assert len(vertices) == len(target['bulges']), e
        for v, b in zip(vertices, target['bulges'], strict=True):
            near(v['bulge'], b, 1, 'corner bulge')
        if target['gap'] == 2:
            a, b = points[1:3]
            vx, vy = target['vertex']
            dx, dy = b[0]-a[0], b[1]-a[1]
            achieved = abs(dx*(vy-a[1])-dy*(vx-a[0]))/length(dx, dy)
            assert abs(achieved-D(sample['distance'])) <= D(sample['distance'])*D('2e-8'), ('chamfer perpendicular distance', str(achieved))
    assert len(points) == len(target['points']), e
    for actual_point, expected_point in zip(points, target['points'], strict=True):
        for got, expected in zip(actual_point, expected_point, strict=True):
            near(float(got), expected, sample['distance'], 'coordinate')
    if target['kind'].startswith('parallel-'):
        for v, original in zip(vertices, sample['shape']['vertices'], strict=True):
            assert v.get('width') == original.get('width'), ('whole source width', v, original)
        assert vertices[-1]['bulge'] == sample['shape']['vertices'][-1]['bulge'], 'dormant terminal bulge'


with localcontext() as ctx:
    ctx.prec = 180
    generate()
    before = hashes()
    result = subprocess.run([os.environ.get('CAD_NODE', 'node'), '--experimental-strip-types', '--input-type=module', '--eval', JS],
                            cwd=ROOT, input=json.dumps(SAMPLES), text=True, capture_output=True, check=True)
    actuals = json.loads(result.stdout)
    failures, counts = [], {}
    for sample, target, actual in zip(SAMPLES, TARGETS, actuals, strict=True):
        try:
            assert actual['id'] == sample['id']
            verify(sample, target, actual)
            counts[target['kind']] = counts.get(target['kind'], 0)+1
        except Exception as error:
            failures.append({'id': sample['id'], 'error': repr(error)})
    after = hashes()
    if before != after:
        failures.append({'id': 'source-stability', 'error': 'Source changed during run; repeat after freeze.'})
    print(json.dumps({'method': __doc__, 'cases': len(SAMPLES), 'passed': counts, 'failed': len(failures), 'failures': failures,
                      'sourceStable': before == after, 'sourceFiles': before}, indent=2))
    raise SystemExit(bool(failures))
