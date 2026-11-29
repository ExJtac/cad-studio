"""Independent retained-width and projection checks through public History Break.

Line stations and widths use exact Fraction arithmetic over original binary64
inputs. Circular controls use independently constructed circle/angle geometry.
Run with CAD_NODE set to pinned Node; all output is JSON on stdout.
"""
from fractions import Fraction as F
from pathlib import Path
import hashlib
import json
import math
import os
import subprocess

ROOT = Path(__file__).resolve().parents[1]


def point(x, y):
    return {'x': x, 'y': y}


def width_at(width, t):
    return float(F(width['start'])*(1-t)+F(width['end'])*t)


def line_station(start, end, pick):
    direction = {k: F(end[k])-F(start[k]) for k in ('x', 'y')}
    numerator = sum((F(pick[k])-F(start[k]))*direction[k] for k in direction)
    denominator = sum(value*value for value in direction.values())
    t = max(F(0), min(F(1), numerator/denominator))
    projected = {k: float(F(start[k])+direction[k]*t) for k in direction}
    return t, projected


def shape(start, end, width, bulge=0.):
    return {'kind': 'polyline', 'id': 'source', 'layerId': '0', 'closed': False,
            'vertices': [{'point': start, 'bulge': bulge, 'width': width},
                         {'point': end, 'bulge': 2., 'width': {'start': 4., 'end': 8.}}]}


samples, expected = [], []
for scale in [2.**-40, 1., 2.**40]:
    for dx, dy in [(10., 0.), (3., 4.), (-8., 15.)]:
        start = point(3*scale, -2*scale)
        end = point(start['x']+dx*scale, start['y']+dy*scale)
        for a, b in [(2., 6.), (6., 2.), (0., 2.)]:
            width = {'start': a*scale, 'end': b*scale}
            for nominal in [.2, .5, .8]:
                for distance in [0., 1e12]:
                    pick = point(start['x']+(dx*nominal-dy*distance)*scale,
                                 start['y']+(dy*nominal+dx*distance)*scale)
                    t, projected = line_station(start, end, pick)
                    samples.append({'id': f'line_{len(samples)}', 'shape': shape(start, end, width), 'first': pick})
                    expected.append({'kind': 'line', 't': t, 'projected': projected})

for start, end, widths, cut in [
    (point(0., 0.), point(1e308, 0.), (0., 1e308), point(1e-308, 0.)),
    (point(1e308, 0.), point(0., 0.), (1e308, 0.), point(1e-308, 0.)),
    (point(0., 0.), point(3., 4.), (2., 6.), point(4e15, -3e15+2)),
    (point(0., 0.), point(10., 0.), (2., 6.), point(-10., 3.)),
    (point(0., 0.), point(10., 0.), (2., 6.), point(20., 3.)),
]:
    width = dict(zip(('start', 'end'), widths))
    t, projected = line_station(start, end, cut)
    samples.append({'id': f'exact_station_{len(samples)}', 'shape': shape(start, end, width), 'first': cut})
    expected.append({'kind': 'line', 't': t, 'projected': projected})

for label, start, end, widths, cut, accept in [
    ('lost_retained_direction', point(1e16, 0.), point(1e16+100, 100.),
     (math.sqrt(2)*2.**34, math.sqrt(2)*2.**34), point(1e16, 1.), False),
    ('retained_direction_control', point(1e16, 0.), point(1e16+100, 100.),
     (math.sqrt(2)*2.**34, math.sqrt(2)*2.**34), point(1e16+50, 50.), True),
    ('subnormal_width_distortion', point(0., 0.), point(1., 0.),
     (0., 2*math.ulp(0.)), point(.75, 0.), False),
    ('subnormal_width_control', point(0., 0.), point(1., 0.),
     (0., 4*math.ulp(0.)), point(.5, 0.), True),
]:
    width = dict(zip(('start', 'end'), widths))
    t, projected = line_station(start, end, cut)
    samples.append({'id': label, 'shape': shape(start, end, width), 'first': cut, 'accept': accept})
    expected.append({'kind': 'line', 't': t, 'projected': projected})

for bulge in [.25, -.25, .5, -.5, 1., -1., 2., -2.]:
    start, end = point(-5., 0.), point(5., 0.)
    center = point(0., 2.5*(1/bulge-bulge))
    radius = 2.5*(abs(bulge)+1/abs(bulge))
    angle = math.atan2(-center['y'], -5.)
    sweep = 4*math.atan(bulge)

    def arc_point(t, offset=0.):
        theta = angle+sweep*t
        return point(center['x']+(radius+offset)*math.cos(theta),
                     center['y']+(radius+offset)*math.sin(theta))

    for w0, w1 in [(2., 6.), (6., 2.), (0., 2.), (12., 16.)]:
        width = {'start': w0, 'end': w1}
        for low, high in [(.25, .75), (.5, .5)]:
            for reverse_picks in [False, True]:
                a, b = arc_point(low), arc_point(high)
                if reverse_picks:
                    a, b = b, a
                intervals = [(0., low), (high, 1.)]
                queries = []
                for lo, hi in intervals:
                    t = (lo+hi)/2
                    local_width = width_at(width, F(t))
                    q = arc_point(t, local_width/4)
                    epsilon = min(1., local_width)/10000
                    queries.append([point(q['x']-epsilon, q['y']-epsilon),
                                    point(q['x']+epsilon, q['y']+epsilon)])
                samples.append({'id': f'arc_{len(samples)}', 'shape': shape(start, end, width, bulge),
                                'first': a, 'second': b, 'queries': queries})
                expected.append({'kind': 'arc', 'intervals': intervals,
                                 'points': [arc_point(low), arc_point(high)]})

paths = ['src/break.ts', 'src/path-slice.ts', 'src/curve-projection.ts', 'src/polyline-width.ts', 'src/polyline-width-curve.ts',
         'src/polyline.ts', 'src/analytic.ts', 'src/cad.ts', 'src/geometry.ts', 'src/selection.ts']


def hashes():
    return {p: hashlib.sha256((ROOT/p).read_bytes()).hexdigest() for p in paths}


before = hashes()
js = '''
import {readFileSync} from 'node:fs';
import {History,parseDocument,serializeDocument} from './src/cad.ts';
import {selectInRegion} from './src/selection.ts';
const samples=JSON.parse(readFileSync(0,'utf8'));
console.log(JSON.stringify(samples.map(s=>{const h=new History();let snapshot,revision,inputAccepted=false;try{
 h.execute({type:'add',entity:s.shape});inputAccepted=true;
 if(s.accept===false){h.execute({type:'rename',name:'Redo witness'});h.undo();}
 const source=serializeDocument(h.document);snapshot=h.document;revision=h.revision;
 let ids=0;const result=h.breakEntity('source',s.first,s.second,()=>`piece${++ids}`);
 const entities=h.document.entities,serialized=serializeDocument(h.document);
 const selected=s.queries?.map(q=>selectInRegion(h.document,...q,'crossing'));
 const native=JSON.stringify(parseDocument(serialized))===JSON.stringify(h.document);
 const oneRevision=h.revision===revision+(result.changed?1:0);
 let undo=true,redo=true;if(result.changed){h.undo();undo=serializeDocument(h.document)===source;
 h.redo();redo=serializeDocument(h.document)===serialized;}
 return {id:s.id,result,entities,selected,native,oneRevision,undo,redo,allocated:ids};
}catch(e){return {id:s.id,error:String(e),inputAccepted,unchanged:h.document===snapshot&&h.revision===revision,canRedo:h.canRedo};}})));
'''
result = subprocess.run([os.environ.get('CAD_NODE', 'node'), '--experimental-strip-types', '--input-type=module', '--eval', js],
                        cwd=ROOT, input=json.dumps(samples), text=True, capture_output=True, check=True)
actuals = json.loads(result.stdout)
counts = {'lines': 0, 'arcs': 0, 'widthValues': 0, 'projectionCoordinates': 0, 'precisionRefusals': 0,
          'retainedInkSelections': 0, 'nativeHistory': 0, 'endpointNoops': 0}
failures = []
for sample, target, actual in zip(samples, expected, actuals, strict=True):
    try:
        assert actual['id'] == sample['id']
        if sample.get('accept') is False:
            assert 'error' in actual and any(s in actual['error'].lower() for s in ('precision', 'represent', 'width')), actual
            assert actual['inputAccepted'] and actual['unchanged'] and actual['canRedo'], actual
            counts['precisionRefusals'] += 1
            continue
        assert 'error' not in actual, actual.get('error')
        assert actual['native'] and actual['oneRevision'] and actual['undo'] and actual['redo']
        original = sample['shape']
        entities = actual['entities']
        if target['kind'] == 'line':
            assert actual['result']['projectedPoints'][0] == target['projected'], (actual['result'], target['projected'])
            counts['projectionCoordinates'] += 2
            t = target['t']
            if t in (0, 1):
                assert actual['result']['changed'] is False and actual['allocated'] == 0
                assert entities[0]['vertices'] == original['vertices']
                counts['endpointNoops'] += 1
                counts['lines'] += 1
                continue
            intervals = [(F(0), t), (t, F(1))]
        else:
            intervals = target['intervals']
        assert len(entities) == 2 and actual['allocated'] == 1
        assert [e['id'] for e in entities] == ['source', 'piece1']
        for i, (entity, (low, high)) in enumerate(zip(entities, intervals, strict=True)):
            assert entity['kind'] == 'polyline' and entity['closed'] is False
            vertices = entity['vertices']
            assert len(vertices) == 2
            if target['kind'] == 'line':
                points = ([original['vertices'][0]['point'], target['projected']] if i == 0
                          else [target['projected'], original['vertices'][1]['point']])
                assert [v['point'] for v in vertices] == points, ([v['point'] for v in vertices], points)
            else:
                assert (vertices[0]['point'] if i == 0 else vertices[1]['point']) == original['vertices'][i]['point']
                cut = vertices[1]['point'] if i == 0 else vertices[0]['point']
                assert math.hypot(*(cut[k]-target['points'][i][k] for k in ('x', 'y'))) < 1e-10
            pair = vertices[0].get('width', {'start': 0., 'end': 0.})
            expected_widths = [width_at(original['vertices'][0]['width'], F(t)) for t in (low, high)]
            for key, value in zip(('start', 'end'), expected_widths):
                if target['kind'] == 'line':
                    assert pair[key] == value, (key, pair[key], value)
                else:
                    assert abs(pair[key]-value) <= max(1., value)*1e-12, (key, pair[key], value)
                counts['widthValues'] += 1
            if i == 0:
                assert vertices[1].get('width') is None and vertices[1]['bulge'] == 0
            else:
                assert vertices[1] == original['vertices'][1]
            if target['kind'] == 'arc':
                expected_bulge = math.tan(math.atan(original['vertices'][0]['bulge'])*(high-low))
                assert abs(vertices[0]['bulge']-expected_bulge) < abs(expected_bulge)*1e-12
                assert entity['id'] in actual['selected'][i], (entity['id'], actual['selected'][i])
                counts['retainedInkSelections'] += 1
        counts['nativeHistory'] += 1
        counts['lines' if target['kind'] == 'line' else 'arcs'] += 1
    except Exception as error:
        failures.append({'id': sample['id'], 'error': repr(error)})
after = hashes()
if before != after:
    failures.append({'id': 'source-stability', 'error': 'Source changed during run; repeat after freeze.'})
print(json.dumps({'method': __doc__, 'passed': counts, 'failed': len(failures), 'failures': failures,
                  'sourceStable': before == after, 'sourceFiles': before}, indent=2))
raise SystemExit(bool(failures))
