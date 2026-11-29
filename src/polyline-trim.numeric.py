"""Independent Trim intersections, retained channels and ink through History.

Straight intersections and widths use exact Fraction arithmetic on binary64
inputs. Circular controls use independent center/radius/ray constructions.
Run with CAD_NODE set to pinned Node; JSON evidence is written to stdout.
"""
from fractions import Fraction as F
from decimal import Decimal, localcontext
from pathlib import Path
import hashlib
import itertools
import json
import math
import os
import subprocess

ROOT = Path(__file__).resolve().parents[1]
samples, targets = [], []


def p(x, y):
    return {'x': x, 'y': y}


def line(a, b, id):
    return {'kind': 'line', 'id': id, 'layerId': '0', 'start': a, 'end': b}


def source(a, b, width, bulge=0):
    return {'kind': 'polyline', 'id': 'source', 'layerId': '0', 'closed': False,
            'vertices': [{'point': a, 'bulge': bulge, 'width': width},
                         {'point': b, 'bulge': 2., 'width': {'start': 7., 'end': 9.}}]}


def at_line(a, b, t):
    return {k: float(F(a[k])+(F(b[k])-F(a[k]))*t) for k in ('x', 'y')}


def station(a, b, q):
    d = {k: F(b[k])-F(a[k]) for k in ('x', 'y')}
    return sum((F(q[k])-F(a[k]))*d[k] for k in d)/sum(v*v for v in d.values())


def intersect(a, b, c, d):
    ax, ay = F(b['x'])-F(a['x']), F(b['y'])-F(a['y'])
    bx, by = F(d['x'])-F(c['x']), F(d['y'])-F(c['y'])
    cx, cy = F(c['x'])-F(a['x']), F(c['y'])-F(a['y'])
    det = ax*by-ay*bx
    if not det:
        return None
    t, u = (cx*by-cy*bx)/det, (cx*ay-cy*ax)/det
    return t if 0 <= t <= 1 and 0 <= u <= 1 else None


def survivors(cuts, pick):
    cuts = sorted(set(c for c in cuts if 0 < c < 1))
    assert cuts and pick not in cuts
    low = max([F(0)]+[c for c in cuts if c < pick])
    high = min([F(1)]+[c for c in cuts if c > pick])
    return ([(F(0), low)] if low else [])+([(high, F(1))] if high < 1 else [])


def add_line(label, shape, boundaries, pick, accept=True):
    a, b = [v['point'] for v in shape['vertices']]
    cuts = [intersect(a, b, e['start'], e['end']) for e in boundaries]
    intervals = survivors([t for t in cuts if t is not None], station(a, b, pick))
    samples.append({'id': label, 'shape': shape, 'boundaries': boundaries, 'pick': pick, 'accept': accept})
    targets.append({'kind': 'line', 'intervals': intervals,
                    'points': [[at_line(a, b, lo), at_line(a, b, hi)] for lo, hi in intervals]})


for scale, direction, widths, reverse, selected in itertools.product(
        [2.**-40, 1., 2.**40], [(10., 0.), (3., 4.), (-8., 15.)], [(2., 6.), (6., 2.), (0., 2.)],
        [False, True], [.1, .5, .9]):
    dx, dy = direction
    a, b = p(3*scale, -2*scale), p((3+dx)*scale, (-2+dy)*scale)
    if reverse:
        a, b = b, a
    boundaries = []
    for i, t in enumerate([.2, .8]):
        q = at_line(a, b, F(t))
        boundaries.append(line(p(q['x']-dy*scale, q['y']+dx*scale),
                               p(q['x']+dy*scale, q['y']-dx*scale), f'boundary{i}'))
    if reverse:
        boundaries.reverse()
    add_line(f'line_{len(samples)}', source(a, b, {'start': widths[0]*scale, 'end': widths[1]*scale}),
             boundaries, at_line(a, b, F(selected)))

for reverse, pick in itertools.product([False, True], [p(0., 0.), p(1., 0.)]):
    a, b = p(0., 0.), p(1e308, 0.)
    pair = {'start': 0., 'end': 1e308}
    if reverse:
        a, b, pair = b, a, {'start': 1e308, 'end': 0.}
    add_line(f'tiny_station_{len(samples)}', source(a, b, pair),
             [line(p(1e-308, -1.), p(1e-308, 1.), 'boundary')], pick)


for cut, accept in [(.5, False), (50., True)]:
    a, b = p(1e16, 0.), p(1e16+100, 100.)
    width = math.sqrt(2)*2.**34
    add_line(f'cap_direction_{cut}', source(a, b, {'start': width, 'end': width}),
             [line(p(1e16-10, cut), p(1e16+110, cut), 'boundary')], b, accept)
for units, cut, accept in [(2, .75, False), (4, .5, True)]:
    add_line(f'subnormal_width_{units}', source(p(0., 0.), p(1., 0.), {'start': 0., 'end': units*math.ulp(0.)}),
             [line(p(cut, -1.), p(cut, 1.), 'boundary')], p(1., 0.), accept)


def arc_point(center, radius, start, sweep, t, offset=0.):
    theta = start+sweep*t
    return p(center['x']+(radius+offset)*math.cos(theta), center['y']+(radius+offset)*math.sin(theta))


def add_arc(label, shape, boundaries, center, radius, start, sweep, cuts, selected):
    intervals = survivors(cuts, selected)
    queries = []
    width = shape['vertices'][0]['width']
    for lo, hi in intervals:
        t = float((lo+hi)/2)
        w = width['start']*(1-t)+width['end']*t
        q = arc_point(center, radius, start, sweep, t, w/4)
        queries.append({'point': q, 'epsilon': min(1., w)*1e-5})
    points = [[shape['vertices'][0]['point'] if lo == 0 else arc_point(center, radius, start, sweep, float(lo)),
               shape['vertices'][1]['point'] if hi == 1 else arc_point(center, radius, start, sweep, float(hi))]
              for lo, hi in intervals]
    samples.append({'id': label, 'shape': shape, 'boundaries': boundaries,
                    'pick': arc_point(center, radius, start, sweep, selected), 'queries': queries})
    targets.append({'kind': 'arc', 'intervals': intervals, 'points': points})


for bulge, widths, selected in itertools.product([.25, -.25, .5, -.5, 1., -1., 2., -2.],
                                                [(2., 6.), (6., 2.), (0., 2.), (12., 16.)], [.1, .5, .9]):
    center = p(0., 2.5*(1/bulge-bulge))
    radius = 2.5*(abs(bulge)+1/abs(bulge))
    start, sweep = math.atan2(-center['y'], -5.), 4*math.atan(bulge)
    boundaries, cuts = [], []
    for i, t in enumerate([.25, .75]):
        end = arc_point(center, 2*radius, start, sweep, t)
        # Exact binary ray direction sets the expected angular station.
        theta = math.atan2(end['y']-center['y'], end['x']-center['x'])
        turn = (theta-start) % (2*math.pi) if sweep > 0 else -((start-theta) % (2*math.pi))
        cuts.append(F(turn/sweep))
        boundaries.append(line(center, end, f'boundary{i}'))
    add_arc(f'arc_ray_{len(samples)}', source(p(-5., 0.), p(5., 0.), dict(zip(('start', 'end'), widths)), bulge),
            boundaries, center, radius, start, sweep, cuts, selected)

for sign, boundary_kind, selected in itertools.product([1., -1.], ['circle', 'arc', 'polyline'], [.1, .5, .9]):
    cy = -4*sign
    boundary = {'id': 'boundary', 'layerId': '0', 'center': p(0., cy), 'radius': 3., 'kind': boundary_kind}
    if boundary_kind == 'arc':
        boundary.update(startAngle=0., sweepAngle=180.)
    elif boundary_kind == 'polyline':
        boundary = {'id': 'boundary', 'layerId': '0', 'kind': 'polyline', 'closed': False,
                    'vertices': [{'point': p(-3., cy), 'bulge': sign}, {'point': p(3., cy), 'bulge': 0.}]}
    t = math.atan2(4., 3.)/math.pi
    add_arc(f'curved_boundary_{len(samples)}', source(p(-5., 0.), p(5., 0.), {'start': 2., 'end': 6.}, sign),
            [boundary], p(0., 0.), 5., math.pi, sign*math.pi, [F(t), F(1-t)], selected)


for sign, selected in itertools.product([1., -1.], [.25, .75]):
    tangent = {'id': 'tangent', 'layerId': '0', 'kind': 'circle', 'center': p(0., -10*sign), 'radius': 5.}
    add_arc(f'tangent_{sign}_{selected}', source(p(-5., 0.), p(5., 0.), {'start': 2., 'end': 6.}, sign),
            [tangent, {**tangent, 'id': 'duplicate'}], p(0., 0.), 5., math.pi, sign*math.pi, [F(.5)], selected)
for sign, duplicate in itertools.product([1., -1.], [False, True]):
    boundaries = [line(p(-9., -2*sign), p(9., -2*sign), 'cut')]
    if duplicate:
        boundaries.append(line(p(-5., -2*sign), p(9., -2*sign), 'same_support'))
    t = math.asin(2/5)/math.pi
    add_arc(f'duplicate_support_{sign}_{duplicate}', source(p(-5., 0.), p(5., 0.), {'start': 2., 'end': 6.}, sign),
            boundaries, p(0., 0.), 5., math.pi, sign*math.pi, [F(t), F(1-t)], .5)


# Chord-relative Decimal circle evaluation avoids subtracting two huge
# nearly equal center/radius floats for shallow authored bulges.
for bulge, tx in itertools.product([2.**-40, -2.**-40, 2.**-80, -2.**-80], [0., 2.**40]):
    with localcontext() as context:
        context.prec = 120
        b = Decimal.from_float(abs(bulge))
        cy = Decimal('2.5')*(1/b-b)
        radius = Decimal('2.5')*(b+1/b)
        def y(x):
            value = Decimal.from_float(x)
            return float((value*value-25)/(cy+(radius*radius-value*value).sqrt()))*math.copysign(1., bulge)
        cut_y = y(2.5)
        r = float(radius)
        low = .5-math.asin(2.5/r)/(4*math.atan(abs(bulge)))
        high = 1-low
        shape = source(p(tx-5, 0.), p(tx+5, 0.), {'start': 2., 'end': 6.}, bulge)
        cuts = [p(tx-2.5, cut_y), p(tx+2.5, cut_y)]
        boundaries = [line(p(q['x'], -1.), p(q['x'], 1.), f'boundary{i}') for i, q in enumerate(cuts)]
        queries = []
        for x in [-3.75, 3.75]:
            t = .5+math.asin(x/r)/(4*math.atan(abs(bulge)))
            queries.append({'point': p(tx+x, y(x)-math.copysign((2+4*t)/4, bulge)), 'epsilon': 1e-3})
        samples.append({'id': f'shallow_{bulge}_{tx}', 'shape': shape, 'boundaries': boundaries,
                        'pick': p(tx, -5*bulge), 'queries': queries})
        targets.append({'kind': 'arc', 'exactPoints': True, 'intervals': [(F(0), F(low)), (F(high), F(1))],
                        'points': [[shape['vertices'][0]['point'], cuts[0]], [cuts[1], shape['vertices'][1]['point']]]})

paths = ['src/polyline-intersections.ts', 'src/cad.ts', 'src/edge-edits.ts', 'src/break.ts', 'src/path-slice.ts', 'src/polyline-trim.ts', 'src/curve-projection.ts', 'src/polyline.ts',
         'src/polyline-width.ts', 'src/polyline-width-curve.ts', 'src/analytic.ts', 'src/selection.ts']


def hashes():
    return {p: hashlib.sha256((ROOT/p).read_bytes()).hexdigest() for p in paths}


before = hashes()
js = '''
import {readFileSync} from 'node:fs';
import {History,parseDocument,serializeDocument} from './src/cad.ts';
import {selectInRegion} from './src/selection.ts';
const samples=JSON.parse(readFileSync(0,'utf8'));
console.log(JSON.stringify(samples.map(s=>{const h=new History();let snapshot,revision,inputAccepted=false;try{
 h.execute({type:'add-many',entities:[s.shape,...s.boundaries]});inputAccepted=true;
 if(s.accept===false){h.execute({type:'rename',name:'Redo witness'});h.undo();}
 const source=serializeDocument(h.document);snapshot=h.document;revision=h.revision;
 h.execute({type:'trim',targetId:'source',boundaryIds:s.boundaries.map(b=>b.id),pick:s.pick,splitId:'piece'});
 const entities=h.document.entities.filter(e=>e.id==='source'||e.id==='piece'),serialized=serializeDocument(h.document);
 const selected=s.queries?.map(q=>selectInRegion(h.document,{x:q.point.x-q.epsilon,y:q.point.y-q.epsilon},
  {x:q.point.x+q.epsilon,y:q.point.y+q.epsilon},'crossing'));
 const native=JSON.stringify(parseDocument(serialized))===JSON.stringify(h.document),oneRevision=h.revision===revision+1;
 const boundariesUnchanged=s.boundaries.every(b=>JSON.stringify(h.document.entities.find(e=>e.id===b.id))===JSON.stringify(snapshot.entities.find(e=>e.id===b.id)));
 h.undo();const undo=serializeDocument(h.document)===source;h.redo();const redo=serializeDocument(h.document)===serialized;
 return {id:s.id,entities,selected,native,oneRevision,undo,redo,boundariesUnchanged};
}catch(e){return {id:s.id,error:String(e),inputAccepted,canRedo:h.canRedo,unchanged:h.document===snapshot&&h.revision===revision};}})));
'''
result = subprocess.run([os.environ.get('CAD_NODE', 'node'), '--experimental-strip-types', '--input-type=module', '--eval', js],
                        cwd=ROOT, input=json.dumps(samples), text=True, capture_output=True, check=True)
actuals = json.loads(result.stdout)
counts = {'lines': 0, 'arcs': 0, 'fragments': 0, 'widthValues': 0, 'inkSelections': 0, 'nativeHistory': 0, 'precisionRefusals': 0}
failures = []
for sample, target, actual in zip(samples, targets, actuals, strict=True):
    try:
        assert actual['id'] == sample['id']
        if sample.get('accept') is False:
            assert 'error' in actual and any(word in actual['error'].lower() for word in ('precision', 'represent', 'width')), actual
            assert actual['inputAccepted'] and actual['unchanged'] and actual['canRedo'], actual
            counts['precisionRefusals'] += 1
            continue
        assert 'error' not in actual, actual.get('error')
        assert actual['native'] and actual['oneRevision'] and actual['undo'] and actual['redo'] and actual['boundariesUnchanged']
        assert len(actual['entities']) == len(target['intervals'])
        original = sample['shape']['vertices']
        for i, (entity, interval, points) in enumerate(zip(actual['entities'], target['intervals'], target['points'], strict=True)):
            assert entity['id'] == ('source' if i == 0 else 'piece') and entity['layerId'] == '0'
            assert entity['kind'] == 'polyline' and not entity['closed'] and len(entity['vertices']) == 2
            low, high = interval
            first, last = entity['vertices']
            if target['kind'] == 'line' or target.get('exactPoints'):
                assert [first['point'], last['point']] == points, ([first['point'], last['point']], points)
            if target['kind'] == 'line':
                assert first['bulge'] == 0
            else:
                for a, b in zip([first['point'], last['point']], points):
                    assert math.hypot(a['x']-b['x'], a['y']-b['y']) < 1e-10, (a, b)
                expected_bulge = math.tan(math.atan(original[0]['bulge'])*float(high-low))
                assert abs(first['bulge']-expected_bulge) < abs(expected_bulge)*1e-12
                assert entity['id'] in actual['selected'][i], actual['selected'][i]
                counts['inkSelections'] += 1
            for key, t in zip(('start', 'end'), (low, high)):
                expected = float(F(original[0]['width']['start'])*(1-t)+F(original[0]['width']['end'])*t)
                got = first.get('width', {'start': 0., 'end': 0.})[key]
                assert got == expected if target['kind'] == 'line' else abs(got-expected) < max(1., expected)*1e-12, (got, expected)
                counts['widthValues'] += 1
            if high == 1:
                assert last == original[-1]
            else:
                assert last == {'point': last['point'], 'bulge': 0}
            counts['fragments'] += 1
        counts['lines' if target['kind'] == 'line' else 'arcs'] += 1
        counts['nativeHistory'] += 1
    except Exception as error:
        failures.append({'id': sample['id'], 'error': repr(error)})
after = hashes()
if before != after:
    failures.append({'id': 'source-stability', 'error': 'Source changed during run; repeat after freeze.'})
print(json.dumps({'method': __doc__, 'passed': counts, 'failed': len(failures), 'failures': failures,
                  'sourceStable': before == after, 'sourceFiles': before}, indent=2))
raise SystemExit(bool(failures))
