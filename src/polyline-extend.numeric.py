"""Independent Extend station, taper and retained-source controls via History.

Line intersections and signed width extrapolation use exact Fraction values
from original binary64 inputs. Circular controls use separate circle/ray math.
JSON evidence goes to stdout; CAD_NODE selects the pinned Node executable.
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


def source(a, b, width, bulge=0.):
    first = {'point': a, 'bulge': bulge}
    if width is not None:
        first['width'] = width
    return {'kind': 'polyline', 'id': 'source', 'layerId': '0', 'closed': False,
            'vertices': [first, {'point': b, 'bulge': 2., 'width': {'start': 7., 'end': 9.}}]}


def at_line(a, b, t):
    return {k: float(F(a[k])+(F(b[k])-F(a[k]))*t) for k in ('x', 'y')}


def intersect(a, b, c, d):
    ax, ay = F(b['x'])-F(a['x']), F(b['y'])-F(a['y'])
    bx, by = F(d['x'])-F(c['x']), F(d['y'])-F(c['y'])
    cx, cy = F(c['x'])-F(a['x']), F(c['y'])-F(a['y'])
    det = ax*by-ay*bx
    if not det:
        return None
    t, u = (cx*by-cy*bx)/det, (cx*ay-cy*ax)/det
    return t if 0 <= u <= 1 else None


def extrapolate(width, t):
    if width is None:
        return 0.
    return float(max(F(0), F(width['start'])+(F(width['end'])-F(width['start']))*t))


def add_line(label, shape, boundaries, endpoint, query=True, accept=True):
    a, b = [v['point'] for v in shape['vertices']]
    cuts = [intersect(a, b, e['start'], e['end']) for e in boundaries]
    candidates = [t for t in cuts if t is not None and (t < 0 if endpoint == 'start' else t > 1)]
    t = max(candidates) if endpoint == 'start' else min(candidates)
    low, high = (t, F(1)) if endpoint == 'start' else (F(0), t)
    width = shape['vertices'][0].get('width')
    widths = [extrapolate(width, low), extrapolate(width, high)] if accept else [0., 0.]
    points = [at_line(a, b, low), at_line(a, b, high)]
    sample = {'id': label, 'shape': shape, 'boundaries': boundaries, 'endpoint': endpoint, 'accept': accept}
    if query and any(widths):
        station = t/2 if endpoint == 'start' else (1+t)/2
        normalized = (station-low)/(high-low)
        local_width = float(F(widths[0])*(1-normalized)+F(widths[1])*normalized)
        q = at_line(a, b, station)
        dx, dy = b['x']-a['x'], b['y']-a['y']
        length = math.hypot(dx, dy)
        sample['query'] = {'point': p(q['x']-dy/length*local_width/4, q['y']+dx/length*local_width/4),
                           'epsilon': min(length, local_width)*1e-5}
    samples.append(sample)
    targets.append({'kind': 'line', 'points': points, 'widths': widths, 'bulge': 0.,
                    'clamped': width is not None and F(width['start'])+(F(width['end'])-F(width['start']))*t < 0})


for scale, direction, widths, endpoint, amount in itertools.product(
        [2.**-40, 1., 2.**40], [(10., 0.), (3., 4.), (-8., 15.)],
        [(2., 6.), (6., 2.), (0., 2.), (2., 0.)], ['start', 'end'], [.5, 1.]):
    dx, dy = direction
    a, b = p(3*scale, -2*scale), p((3+dx)*scale, (-2+dy)*scale)
    parameters = [-amount, -2*amount, .5, 2.] if endpoint == 'start' else [1+amount, 1+2*amount, .5, -1.]
    boundaries = []
    for i, t in enumerate(parameters):
        q = at_line(a, b, F(t))
        boundaries.append(line(p(q['x']-dy*scale, q['y']+dx*scale),
                               p(q['x']+dy*scale, q['y']-dx*scale), f'boundary{i}'))
    if endpoint == 'start':
        boundaries.reverse()
    add_line(f'line_{len(samples)}', source(a, b, {'start': widths[0]*scale, 'end': widths[1]*scale}), boundaries, endpoint)

for a, b, width, endpoint, cut in [
    (p(0., 0.), p(1e-308, 0.), {'start': 0., 'end': 1e-308}, 'end', 1e308),
    (p(1e-308, 0.), p(0., 0.), {'start': 1e-308, 'end': 0.}, 'start', 1e308),
    (p(0., 0.), p(1e308, 0.), {'start': 0., 'end': 1e308}, 'start', -1e-308),
    (p(1e308, 0.), p(0., 0.), {'start': 1e308, 'end': 0.}, 'end', -1e-308),
    (p(0., 0.), p(10., 0.), None, 'start', -5.),
    (p(0., 0.), p(10., 0.), None, 'end', 15.),
]:
    add_line(f'exact_range_{len(samples)}', source(a, b, width), [line(p(cut, -1.), p(cut, 1.), 'boundary')], endpoint, False)


for cut, accept in [(101., False), (150., True)]:
    width = math.sqrt(2)*2.**34
    add_line(f'cap_direction_{cut}', source(p(1e16, 0.), p(1e16+100, 100.), {'start': width, 'end': width}),
             [line(p(1e16-10, cut), p(1e16+200, cut), 'boundary')], 'end', False, accept)
for scale, accept in [(1e308, False), (1e307, True)]:
    add_line(f'width_overflow_{scale}', source(p(0., 0.), p(1., 0.), {'start': scale, 'end': 1.5*scale}),
             [line(p(2., -1.), p(2., 1.), 'boundary')], 'end', False, accept)


def circle_point(center, radius, angle):
    return p(center['x']+radius*math.cos(angle), center['y']+radius*math.sin(angle))


for bulge, widths, endpoint in itertools.product([.25, -.25, .5, -.5, 1., -1., 2., -2.],
                                                [(2., 6.), (6., 2.), (0., 2.), (100., 1.)], ['start', 'end']):
    center = p(0., 2.5*(1/bulge-bulge))
    radius = 2.5*(abs(bulge)+1/abs(bulge))
    start = math.atan2(-center['y'], -5.)
    sweep = 4*math.atan(bulge)
    sign = math.copysign(1., bulge)
    increment = min(.75*abs(sweep), .25*(2*math.pi-abs(sweep)))
    anchor = start if endpoint == 'start' else start+sweep
    outward = -sign if endpoint == 'start' else sign
    boundaries, cuts = [], []
    for i, delta in enumerate([increment, 2*increment]):
        end = circle_point(center, 2*radius, anchor+outward*delta)
        theta = math.atan2(end['y']-center['y'], end['x']-center['x'])
        progress = ((theta-anchor)*outward) % (2*math.pi)
        cuts.append((-progress/abs(sweep)) if endpoint == 'start' else 1+progress/abs(sweep))
        boundaries.append(line(center, end, f'boundary{i}'))
    t = max(cuts) if endpoint == 'start' else min(cuts)
    low, high = (t, 1.) if endpoint == 'start' else (0., t)
    width = dict(zip(('start', 'end'), widths))
    output_widths = [extrapolate(width, F(low)), extrapolate(width, F(high))]
    shape = source(p(-5., 0.), p(5., 0.), width, bulge)
    points = [shape['vertices'][0]['point'] if low == 0 else circle_point(center, radius, start+sweep*low),
              shape['vertices'][1]['point'] if high == 1 else circle_point(center, radius, start+sweep*high)]
    probe = t/2 if endpoint == 'start' else (1+t)/2
    local = (probe-low)/(high-low)
    local_width = output_widths[0]*(1-local)+output_widths[1]*local
    samples.append({'id': f'arc_{len(samples)}', 'shape': shape, 'boundaries': boundaries, 'endpoint': endpoint,
                    'query': {'point': circle_point(center, radius+local_width/4, start+sweep*probe),
                              'epsilon': min(1., local_width)*1e-5}})
    targets.append({'kind': 'arc', 'points': points, 'widths': output_widths,
                    'bulge': math.tan(sweep*(high-low)/4), 'clamped': extrapolate(width, F(t)) == 0.})


# Tiny real extensions must not disappear when their angular increment is
# below the stored sweep's ULP. Authored endpoint movement is still distinct.
for label, shape, boundary, result_point in [
    ('tiny_quarter', source(p(1., 0.), p(0., 1.), {'start': 2., 'end': 4.}, .41421356237309503),
     line(p(-2.**-54, .9), p(-2.**-54, 1.1), 'boundary'), p(-2.**-54, 1.)),
    ('tiny_semicircle', source(p(-5., 0.), p(5., 0.), {'start': 2., 'end': 6.}, 1.),
     line(p(4., 2.**-60), p(6., 2.**-60), 'boundary'), p(5., 2.**-60)),
]:
    samples.append({'id': label, 'shape': shape, 'boundaries': [boundary], 'endpoint': 'end'})
    targets.append({'kind': 'arc', 'exactPoints': True, 'points': [shape['vertices'][0]['point'], result_point],
                    'widths': list(shape['vertices'][0]['width'].values()), 'bulge': shape['vertices'][0]['bulge'], 'clamped': False})

# Two forward roots can have distinct coordinates but the same rounded angle.
# The exact circle and horizontal cutter determine the nearest root; boundary
# input order cannot decide which one wins.
for reverse in [False, True]:
    bulge = .41421356237309503
    center = F(1, 2)-(1-F(bulge)**2)/(4*F(bulge))
    r2 = (1-center)**2+center**2
    y = math.nextafter(.125, math.inf)
    with localcontext() as context:
        context.prec = 160
        dec = lambda value: Decimal(value.numerator)/Decimal(value.denominator)
        x = float(dec(center)-(dec(r2-(F(y)-center)**2)).sqrt())
    sweep = 4*math.atan(bulge)
    old_start = math.atan2(-float(center), 1-float(center))
    total = math.atan2(y-float(center), x-float(center))-old_start
    shape = source(p(1., 0.), p(0., 1.), {'start': 2., 'end': 4.}, bulge)
    boundaries = [line(p(-1.1, value), p(-.9, value), f'boundary{i}') for i,value in enumerate([.125, y])]
    if reverse:
        boundaries.reverse()
    samples.append({'id': f'equal_rounded_angle_{reverse}', 'shape': shape, 'boundaries': boundaries, 'endpoint': 'end'})
    targets.append({'kind': 'arc', 'exactPoints': True, 'points': [p(1., 0.), p(x, y)],
                    'widths': [2., 2+2*total/sweep], 'bulge': math.tan(total/4), 'clamped': False})


for kind, endpoint in itertools.product(['circle', 'arc', 'polyline'], ['start', 'end']):
    center_x = 5. if endpoint == 'end' else 2.
    boundary = {'kind': kind, 'id': 'boundary', 'layerId': '0', 'center': p(center_x, 0.), 'radius': 2.}
    if kind == 'arc':
        # Only the right half is finite: reject the nearer left root at end.
        boundary.update(startAngle=270., sweepAngle=180.)
    elif kind == 'polyline':
        boundary = {'kind': kind, 'id': 'boundary', 'layerId': '0', 'closed': False,
                    'vertices': [{'point': p(center_x-2, 0.), 'bulge': 1.}, {'point': p(center_x+2, 0.), 'bulge': 0.}]}
    a, b = (p(0., 0.), p(1., 0.)) if endpoint == 'end' else (p(6., 0.), p(7., 0.))
    x = (7. if kind == 'arc' else 3.) if endpoint == 'end' else 4.
    t = F(x-a['x'])/F(b['x']-a['x'])
    shape = source(a, b, {'start': 2., 'end': 6.})
    widths = [2., extrapolate(shape['vertices'][0]['width'], t)] if endpoint == 'end' else [extrapolate(shape['vertices'][0]['width'], t), 6.]
    samples.append({'id': f'line_{kind}_{endpoint}', 'shape': shape, 'boundaries': [boundary], 'endpoint': endpoint})
    targets.append({'kind': 'line', 'points': [a, p(x, 0.)] if endpoint == 'end' else [p(x, 0.), b],
                    'widths': widths, 'bulge': 0., 'clamped': endpoint == 'start'})

    boundary = {'kind': kind, 'id': 'boundary', 'layerId': '0', 'center': p(0., 4.), 'radius': 3.}
    if kind == 'arc':
        boundary.update(startAngle=0., sweepAngle=180.)
    elif kind == 'polyline':
        boundary = {'kind': kind, 'id': 'boundary', 'layerId': '0', 'closed': False,
                    'vertices': [{'point': p(-3., 4.), 'bulge': 1.}, {'point': p(3., 4.), 'bulge': 0.}]}
    shape = source(p(-5., 0.), p(5., 0.), {'start': 2., 'end': 6.}, 1.)
    advance = math.atan2(4., 3.)
    t = 1+advance/math.pi if endpoint == 'end' else -advance/math.pi
    value = extrapolate(shape['vertices'][0]['width'], F(t))
    samples.append({'id': f'arc_{kind}_{endpoint}', 'shape': shape, 'boundaries': [boundary], 'endpoint': endpoint})
    targets.append({'kind': 'arc', 'exactPoints': True,
                    'points': [p(-5., 0.), p(3., 4.)] if endpoint == 'end' else [p(-3., 4.), p(5., 0.)],
                    'widths': [2., value] if endpoint == 'end' else [value, 6.],
                    'bulge': math.tan((math.pi+advance)/4), 'clamped': False})

paths = ['src/polyline-extend.ts', 'src/polyline-intersections.ts', 'src/path-slice.ts', 'src/cad.ts', 'src/edge-edits.ts', 'src/polyline-width.ts', 'src/polyline-width-curve.ts',
         'src/polyline.ts', 'src/analytic.ts', 'src/curve-projection.ts', 'src/selection.ts']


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
 snapshot=h.document;revision=h.revision;const source=serializeDocument(snapshot);
 h.execute({type:'extend',targetId:'source',boundaryIds:s.boundaries.map(b=>b.id),endpoint:s.endpoint});
 const entity=h.document.entities.find(e=>e.id==='source'),serialized=serializeDocument(h.document);
 const q=s.query;const selected=q?selectInRegion(h.document,{x:q.point.x-q.epsilon,y:q.point.y-q.epsilon},
  {x:q.point.x+q.epsilon,y:q.point.y+q.epsilon},'crossing').includes('source'):undefined;
 const native=JSON.stringify(parseDocument(serialized))===JSON.stringify(h.document),oneRevision=h.revision===revision+1;
 const boundariesUnchanged=s.boundaries.every(b=>JSON.stringify(h.document.entities.find(e=>e.id===b.id))===JSON.stringify(snapshot.entities.find(e=>e.id===b.id)));
 h.undo();const undo=serializeDocument(h.document)===source;h.redo();const redo=serializeDocument(h.document)===serialized;
 return {id:s.id,entity,selected,native,oneRevision,undo,redo,boundariesUnchanged};
}catch(e){return {id:s.id,error:String(e),inputAccepted,unchanged:h.document===snapshot&&h.revision===revision,canRedo:h.canRedo};}})));
'''
result = subprocess.run([os.environ.get('CAD_NODE', 'node'), '--experimental-strip-types', '--input-type=module', '--eval', js],
                        cwd=ROOT, input=json.dumps(samples), text=True, capture_output=True, check=True)
actuals = json.loads(result.stdout)
counts = {'lines': 0, 'arcs': 0, 'widthValues': 0, 'clamps': 0, 'extendedInk': 0, 'nativeHistory': 0, 'precisionRefusals': 0}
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
        entity = actual['entity']
        assert entity['id'] == 'source' and entity['layerId'] == '0' and entity['kind'] == 'polyline' and not entity['closed']
        assert len(entity['vertices']) == 2
        first, last = entity['vertices']
        if target['kind'] == 'line' or target.get('exactPoints'):
            assert [first['point'], last['point']] == target['points'], ([first['point'], last['point']], target['points'])
        if target['kind'] == 'line':
            assert first['bulge'] == 0
        else:
            for a, b in zip([first['point'], last['point']], target['points']):
                assert math.hypot(a['x']-b['x'], a['y']-b['y']) < 1e-10, (a, b)
            assert abs(first['bulge']-target['bulge']) < abs(target['bulge'])*1e-12, (first['bulge'], target['bulge'])
        for key, expected in zip(('start', 'end'), target['widths']):
            got = first.get('width', {'start': 0., 'end': 0.})[key]
            assert got == expected if target['kind'] == 'line' else abs(got-expected) < max(1., expected)*1e-12, (got, expected)
            counts['widthValues'] += 1
        assert {k:v for k,v in last.items() if k != 'point'} == {k:v for k,v in sample['shape']['vertices'][-1].items() if k != 'point'}
        if sample.get('query'):
            assert actual['selected'], sample['query']
            counts['extendedInk'] += 1
        counts['lines' if target['kind'] == 'line' else 'arcs'] += 1
        counts['clamps'] += int(target['clamped'])
        counts['nativeHistory'] += 1
    except Exception as error:
        failures.append({'id': sample['id'], 'error': repr(error)})
after = hashes()
if before != after:
    failures.append({'id': 'source-stability', 'error': 'Source changed during run; repeat after freeze.'})
print(json.dumps({'method': __doc__, 'passed': counts, 'failed': len(failures), 'failures': failures,
                  'sourceStable': before == after, 'sourceFiles': before}, indent=2))
raise SystemExit(bool(failures))
