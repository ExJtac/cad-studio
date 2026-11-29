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
                                   (4., math.nextafter(2., 0.), 1), (4., 2.-1e-9, 1),
                                   (4., math.nextafter(2., math.inf), 0), (4., 2.+1e-9, 0),
                                   (4e-8, 1e-8, 1), (4e8, 1e8, 1)]:
        source = shape([point(0, 0), point(side, 0), point(side, side), point(0, side)], closed=True)
        low, high = D(distance), D(side)-D(distance)
        add(f'square_{len(SAMPLES)}', source, distance, point(side/2, side/2),
            {'kind': 'square', 'count': count, 'low': low, 'high': high})


    dumbbell = [(0, 0), (4, 0), (4, 1.5), (8, 1.5), (8, 0), (12, 0),
                (12, 4), (8, 4), (8, 2.5), (4, 2.5), (4, 4), (0, 4)]
    for scale, gap, amount in itertools.product([1e-8, 1., 1e8], [0, 1, 2], [.49, .5-1e-9, .5+1e-9, .6]):
        source = shape([point(x*scale, y*scale) for x, y in dumbbell], closed=True)
        distance = amount*scale
        add(f'neck_{len(SAMPLES)}', source, distance, point(2*scale, 2*scale),
            {'kind': 'neck', 'count': 1 if amount < .5 else 2, 'scale': scale, 'amount': amount, 'gap': gap}, gap)


    for n, scale, rotation in [(16, 1., 0.), (32, 1., 0.), (64, 1., 0.), (32, 1e-8, 0.), (32, 1e8, 0.), (32, 1., .123)]:
        points = [point(100*scale*math.cos(2*math.pi*i/n+rotation), 100*scale*math.sin(2*math.pi*i/n+rotation)) for i in range(n)]
        original = list(map(dec, points))
        distance = D(scale)
        normals = []
        for a, b in zip(original, original[1:]+original[:1]):
            dx, dy = b[0]-a[0], b[1]-a[1]
            norm = length(dx, dy)
            normals.append((-dy/norm, dx/norm))
        expected = []
        for i, vertex in enumerate(original):
            a, b = normals[i-1], normals[i]
            determinant = a[0]*b[1]-a[1]*b[0]
            expected.append((vertex[0]+distance*(b[1]-a[1])/determinant,
                             vertex[1]+distance*(a[0]-b[0])/determinant))
        add(f'convex_{len(SAMPLES)}', shape(points, closed=True), scale, point(0, 0),
            {'kind': 'convex', 'points': expected})


    for base, epsilon in itertools.product([0., 1e6], [1e-4, 1e-6, 1e-8, 1e-10]):
        source = shape([point(base+3, base+5), point(base+13, base+9), point(base+3, base+5+epsilon)])
        add(f'miter_{len(SAMPLES)}', source, 1., point(base+8, base+5),
            {'kind': 'miter', 'mayRefusePrecision': epsilon <= 1e-8})


def generate_through():
    # Points come from independent Decimal offsets, never production output.
    # Both an interior point and an endpoint must lie on the finite result.
    for sample, target in list(zip(SAMPLES, TARGETS, strict=True)):
        if target['kind'] not in ('parallel-line', 'parallel-arc'):
            continue
        a, b = target['points'][0], target['points'][-1]
        middle = target['points'][1] if target['kind'] == 'parallel-arc' else ((a[0]+b[0])/2, (a[1]+b[1])/2)
        for name, witness in [('middle', middle), ('endpoint', a)]:
            request = {**sample, 'id': f"through_{name}_{sample['id']}", 'through': point(*witness)}
            SAMPLES.append(request)
            TARGETS.append(target)


def generate_through_corners():
    for scale, rotation, reverse, gap, x in itertools.product([2.**-30, 1., 2.**30], [0, 1], [False, True], [0, 1, 2], [12, 13]):
        def transform(x, y):
            x, y = D(x)*D(scale), D(y)*D(scale)
            return (-y, x) if rotation else (x, y)
        # Sharp: the surviving vertical rail supplies the farther normal.
        # Round: distance from original corner. Chamfer: corner-bisector normal.
        d = D(x-10) if gap == 0 else length(D(x-10), D(2)) if gap == 1 else D(x-8)/D(2).sqrt()
        corner = [(10+d, -d)] if gap == 0 else [(10, -d), (10+d, 0)] if gap == 1 else [(10+d*(D(2).sqrt()-1), -d), (10+d, -d*(D(2).sqrt()-1))]
        expected = [transform(a, b) for a, b in [(0, -d), *corner, (10+d, 10)]]
        source = [point(*transform(a, b)) for a, b in [(0, 0), (10, 0), (10, 10)]]
        bulges = [D(0)]*len(expected)
        if gap == 1: bulges[1] = D(2).sqrt()-1
        if reverse:
            source.reverse(); expected.reverse()
            bulges = [-b for b in reversed(bulges[:-1])]+[D(0)]
        add(f'through_corner_{len(SAMPLES)}', shape(source), float(d*D(scale)), point(*transform(x, -2)),
            {'kind': 'corner', 'points': expected, 'bulges': bulges, 'vertex': transform(10, 0), 'gap': gap}, gap)
        SAMPLES[-1]['through'] = SAMPLES[-1]['side']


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
  h.execute({type:'rename',name:'Redo witness'});const lastAssignedRevision=h.revision;h.undo();snapshot=h.document;revision=h.revision;
  const source=serializeDocument(snapshot);
  const allocate=()=>`offset${++allocated}`;
  const result=s.through ? h.offsetEntityRequest('source',{kind:'through',point:s.through},allocate,{gapMode:s.gapMode}) : h.offsetEntity('source',s.distance,s.side,allocate,s.gapMode);
  const output=h.document.entities.filter(e=>result.outputIds.includes(e.id));
  const serialized=serializeDocument(h.document),sameSource=JSON.stringify(h.document.entities.find(e=>e.id==='source'))===JSON.stringify(snapshot.entities[0]);
  const native=JSON.stringify(parseDocument(serialized))===JSON.stringify(h.document);
  const changed=result.changed,oneRevision=changed?h.revision===lastAssignedRevision+1:h.revision===revision;
  const emptyUnchanged=changed?undefined:h.document===snapshot&&h.canRedo;
  let undo=true,redo=true;if(changed){h.undo();undo=serializeDocument(h.document)===source;h.redo();redo=serializeDocument(h.document)===serialized;}
  return {id:s.id,output,result,allocated,sameSource,native,oneRevision,emptyUnchanged,undo,redo};
 }catch(e){return {id:s.id,error:String(e),inputAccepted,allocated,unchanged:h.document===snapshot&&h.revision===revision&&h.canRedo};}
})));
'''


def near(got, expected, distance, label):
    assert abs(D(got)-expected) <= abs(D(distance))*D('2e-8')+D(math.ulp(got))*2, (label, got, str(expected))


def verify(sample, target, actual):
    if 'error' in actual and target.get('mayRefusePrecision'):
        assert any(word in actual['error'].lower() for word in ('precision', 'represent')), actual
        assert actual['inputAccepted'] and actual['unchanged'] and actual['allocated'] == 0, actual
        return
    assert 'error' not in actual, actual
    assert actual['sameSource'] and actual['native'] and actual['oneRevision'] and actual['undo'] and actual['redo'], actual
    expected_count = target.get('count', 1)
    assert len(actual['output']) == expected_count and actual['allocated'] == expected_count, actual
    if not expected_count:
        assert not actual['result']['changed'] and actual['emptyUnchanged'], actual
        return
    if target['kind'] == 'neck':
        scale, distance = D(target['scale']), D(sample['distance'])
        original = [dec(v['point']) for v in sample['shape']['vertices']]
        def clearance(q):
            best = None
            for a, b in zip(original, original[1:]+original[:1]):
                dx, dy = b[0]-a[0], b[1]-a[1]
                t = max(D(0), min(D(1), ((q[0]-a[0])*dx+(q[1]-a[1])*dy)/(dx*dx+dy*dy)))
                value = length(q[0]-a[0]-dx*t, q[1]-a[1]-dy*t)
                best = value if best is None else min(best, value)
            return best
        for i, entity in enumerate(actual['output'], 1):
            assert entity['id'] == f'offset{i}' and entity['layerId'] == '0' and entity['kind'] == 'polyline' and entity['closed'], entity
            vertices = entity['vertices']
            assert len(vertices) >= 3
            witnesses = [dec(v['point']) for v in vertices]
            for a, b in zip(vertices, vertices[1:]+vertices[:1]):
                if a['bulge']:
                    witnesses.append(arc_middle(a['point'], b['point'], a['bulge']))
                else:
                    u, v = dec(a['point']), dec(b['point'])
                    witnesses.append(((u[0]+v[0])/2, (u[1]+v[1])/2))
            for q in witnesses:
                assert clearance(q)+scale*D('1e-13') >= distance, ('insufficient neck clearance', tuple(map(str, q)), str(clearance(q)), str(distance))
        # Both lobes must survive: counts alone could pass duplicate/small fragments.
        extents = []
        for entity in actual['output']:
            coords = [dec(v['point']) for v in entity['vertices']]
            extents.append((min(q[0] for q in coords), max(q[0] for q in coords), min(q[1] for q in coords), max(q[1] for q in coords)))
        extents.sort()
        tolerance = scale*D('1e-12')
        assert abs(extents[0][0]-distance) < tolerance and abs(extents[-1][1]-(12*scale-distance)) < tolerance, extents
        for extent in extents:
            assert abs(extent[2]-distance) < tolerance and abs(extent[3]-(4*scale-distance)) < tolerance, extents
        return
    e = actual['output'][0]
    assert e['kind'] == 'polyline' and e['layerId'] == '0' and e['id'] == 'offset1', e
    vertices = e['vertices']
    if target['kind'] == 'miter':
        assert not e['closed'] and len(vertices) >= 3 and all(v['bulge'] == 0 for v in vertices), e
        original = [dec(v['point']) for v in sample['shape']['vertices']]
        def distances(q):
            return [((b[0]-a[0])*(q[1]-a[1])-(b[1]-a[1])*(q[0]-a[0]))/length(b[0]-a[0], b[1]-a[1]) for a, b in zip(original, original[1:])]
        threshold = D(2)**-26
        for v in vertices:
            assert min(abs(d+1) for d in distances(dec(v['point']))) <= threshold, ('vertex left both original offset supports', v)
        miter = max(vertices, key=lambda v: v['point']['x'])
        errors = [abs(d+1) for d in distances(dec(miter['point']))]
        assert max(errors) <= threshold, ('miter exceeds requested-distance precision', list(map(str, errors)))
        return
    if target['kind'] == 'convex':
        assert e['closed'] and len(vertices) == len(target['points']), e
        start = min(range(len(vertices)), key=lambda i: sum((D(vertices[0]['point'][axis])-target['points'][i][j])**2 for j, axis in enumerate(('x', 'y'))))
        expected = target['points'][start:]+target['points'][:start]
        for v, q in zip(vertices, expected, strict=True):
            assert v['bulge'] == 0, v
            for axis, coordinate in zip(('x', 'y'), q, strict=True):
                near(v['point'][axis], coordinate, sample['distance'], 'convex offset support intersection')
        return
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
    if 'through' in sample:
        q = dec(sample['through'])
        tolerance = D(sample['distance'])*D('2e-8') + max(D(math.ulp(float(q[0]))), D(math.ulp(float(q[1]))))*2
        misses = []
        for first, second in zip(vertices, vertices[1:]):
            a, b = dec(first['point']), dec(second['point'])
            if not first['bulge']:
                dx, dy = b[0]-a[0], b[1]-a[1]
                t = ((q[0]-a[0])*dx+(q[1]-a[1])*dy)/(dx*dx+dy*dy)
                t = min(D(1), max(D(0), t))
                misses.append(length(q[0]-a[0]-t*dx, q[1]-a[1]-t*dy))
            else:
                cx, cy, radius = circle(first['point'], second['point'], first['bulge'])
                radial = abs(length(q[0]-cx, q[1]-cy)-radius)
                # Signed angular membership is independent of production projection.
                start_angle = math.atan2(float(a[1]-cy), float(a[0]-cx))
                query_angle = math.atan2(float(q[1]-cy), float(q[0]-cx))
                sweep = 4*math.atan(first['bulge'])
                travel = ((query_angle-start_angle) * (1 if sweep > 0 else -1)) % (2*math.pi)
                endpoint = min(length(q[0]-a[0], q[1]-a[1]), length(q[0]-b[0], q[1]-b[1]))
                misses.append(min(endpoint, radial) if travel <= abs(sweep)+2e-14 else endpoint)
        miss = min(misses)
        assert miss <= tolerance, ('Through point missed output locus', str(miss), str(tolerance))
    if target['kind'].startswith('parallel-'):
        for v, original in zip(vertices, sample['shape']['vertices'], strict=True):
            assert v.get('width') == original.get('width'), ('whole source width', v, original)
        assert vertices[-1]['bulge'] == sample['shape']['vertices'][-1]['bulge'], 'dormant terminal bulge'


with localcontext() as ctx:
    ctx.prec = 180
    generate()
    generate_through()
    generate_through_corners()
    before = hashes()
    result = subprocess.run([os.environ.get('CAD_NODE', 'node'), '--experimental-strip-types', '--input-type=module', '--eval', JS],
                            cwd=ROOT, input=json.dumps(SAMPLES), text=True, capture_output=True, check=True)
    actuals = json.loads(result.stdout)
    failures, counts = [], {}
    for sample, target, actual in zip(SAMPLES, TARGETS, actuals, strict=True):
        try:
            assert actual['id'] == sample['id']
            verify(sample, target, actual)
            category = 'precisionRefusals' if 'error' in actual else ('through-' if 'through' in sample else '')+target['kind']
            counts[category] = counts.get(category, 0)+1
        except Exception as error:
            failures.append({'id': sample['id'], 'error': repr(error)})
    after = hashes()
    if before != after:
        failures.append({'id': 'source-stability', 'error': 'Source changed during run; repeat after freeze.'})
    print(json.dumps({'method': __doc__, 'cases': len(SAMPLES), 'passed': counts, 'failed': len(failures), 'failures': failures,
                      'sourceStable': before == after, 'sourceFiles': before}, indent=2))
    raise SystemExit(bool(failures))
