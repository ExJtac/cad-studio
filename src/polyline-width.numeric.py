"""Independent Fraction/Decimal checks of original-input polyline width ink.

Run with pinned Node on PATH or CAD_NODE=/path/to/node. No generated files.
All observations come from actual native admission, outline, bounds and region
selection; the oracle does not call application geometry helpers.
"""
from decimal import Decimal, localcontext
from fractions import Fraction
from pathlib import Path
import hashlib
import json
import os
import subprocess

ROOT = Path(__file__).resolve().parents[1]
D = Decimal.from_float

def decimal_fraction(value):
    return Decimal(value.numerator) / Decimal(value.denominator)

def original_delta(a, b):
    return tuple(decimal_fraction(Fraction(b[k]) - Fraction(a[k])) for k in ('x', 'y'))

def expected(sample):
    a, b = sample['start'], sample['end']
    dx, dy = original_delta(a, b)
    length = (dx * dx + dy * dy).sqrt()
    normal = (-dy / length, dx / length)
    corners = []
    for point, width in [(a, sample['width']['start']), (b, sample['width']['end'])]:
        half = D(width) / 2
        for side in ([1, -1] if half else [0]):
            offset = tuple(side * half * n for n in normal)
            corners.append({'point': tuple(D(point[k]) + offset[i] for i, k in enumerate(('x', 'y'))),
                            'center': tuple(D(point[k]) for k in ('x', 'y')), 'offset': offset})
    return corners, length, normal

samples = []
for tag, scale, ox, oy in [('small', 2.**-200, 0., 0.), ('unit', 1., 0., 0.),
                          ('large', 2.**200, 0., 0.), ('translated', 1., 1e6, -2e6)]:
    for di, (dx, dy) in enumerate([(1, 0), (0, 1), (3, 4), (-3, 4), (8, -15), (-8, -15), (1, 2**-20), (2**-20, 1)]):
        if tag == 'translated' and di >= 6:
            continue  # Separate paired precision refusal, below.
        for w0, w1 in [(0, 2), (2, 0), (2, 6), (7, 3), (1, 1)]:
            for reverse in [False, True]:
                start = {'x': ox + 3 * scale, 'y': oy - 2 * scale}
                end = {'x': start['x'] + 10 * dx * scale, 'y': start['y'] + 10 * dy * scale}
                widths = [w0 * scale, w1 * scale]
                if reverse:
                    start, end, widths = end, start, widths[::-1]
                sample = {'id': f'{tag}_{di}_{w0}_{w1}_{reverse}', 'start': start, 'end': end,
                          'width': dict(zip(('start', 'end'), widths))}
                with localcontext() as ctx:
                    ctx.prec = 120
                    _, length, normal = expected(sample)
                    middle = tuple((D(start[k]) + D(end[k])) / 2 for k in ('x', 'y'))
                    mean_width = sum(map(D, widths)) / 2
                    radius = min(length, mean_width) / 100
                    def box(distance):
                        center = tuple(middle[i] + normal[i] * distance for i in range(2))
                        return [{'x': float(center[0]-radius), 'y': float(center[1]-radius)},
                                {'x': float(center[0]+radius), 'y': float(center[1]+radius)}]
                    sample['inside'] = box(mean_width / 4)
                    sample['outside'] = box(max(map(D, widths)) + length)
                samples.append(sample)

precision = [
    {'id': 'normalization_underflow_triangle', 'start': {'x': 0., 'y': 0.}, 'end': {'x': 1e-300, 'y': 1e100}, 'width': {'start': 1e308, 'end': 0.}, 'accept': True},
    {'id': 'normalization_underflow_far_cap', 'start': {'x': 0., 'y': 0.}, 'end': {'x': 1e-300, 'y': 1e100}, 'width': {'start': 1e308, 'end': 1e308}, 'accept': False},
    {'id': 'translated_normal_component_lost', 'start': {'x': 1e16, 'y': 0.}, 'end': {'x': 1e16+10, 'y': 10.}, 'width': {'start': 2., 'end': 2.}, 'accept': False},
    {'id': 'origin_normal_component_control', 'start': {'x': 0., 'y': 0.}, 'end': {'x': 10., 'y': 10.}, 'width': {'start': 2., 'end': 2.}, 'accept': True},
]
inputs = samples + precision
sources = ['src/polyline-width.ts', 'src/polyline.ts', 'src/analytic.ts', 'src/cad.ts', 'src/geometry.ts', 'src/selection.ts', 'src/blocks.ts', 'src/transform.ts']
def hashes():
    return {name: hashlib.sha256((ROOT/name).read_bytes()).hexdigest() for name in sources}
before = hashes()
js = '''
import {readFileSync} from 'node:fs';
import {polylineWidthInk} from './src/polyline-width.ts';
import {History,bounds} from './src/cad.ts';
import {shapeOutline} from './src/geometry.ts';
import {selectInRegion} from './src/selection.ts';
const inputs=JSON.parse(readFileSync(0,'utf8'));
console.log(JSON.stringify(inputs.map(sample=>{try{
 const h=new History();h.execute({type:'add',entity:{kind:'polyline',id:'p',layerId:'0',closed:false,vertices:[{point:sample.start,bulge:0,width:sample.width},{point:sample.end,bulge:0}]}});
 const entity=h.document.entities[0],patches=polylineWidthInk(entity),outline=shapeOutline(entity);
 if(patches.some(p=>p.kind!=='polygon')) throw Error('Straight strip acquired a curved patch');
 return {id:sample.id,ink:patches.map(p=>p.points),bounds:bounds([entity]),outline,
 inside:sample.inside?selectInRegion(h.document,...sample.inside,'crossing'):undefined,
 outside:sample.outside?selectInRegion(h.document,...sample.outside,'crossing'):undefined};
}catch(error){return {id:sample.id,error:String(error)};}})));
'''
result = subprocess.run([os.environ.get('CAD_NODE', 'node'), '--experimental-strip-types', '--input-type=module', '--eval', js],
                        cwd=ROOT, input=json.dumps(inputs), text=True, capture_output=True, check=True)
actuals = json.loads(result.stdout)
failures = []
counts = {'regularStrips': 0, 'capComponents': 0, 'bounds': 0, 'insideSelections': 0, 'outsideSelections': 0, 'precision': 0}
maximum = Decimal(0)
with localcontext() as ctx:
    ctx.prec = 450
    for sample, actual in zip(inputs, actuals, strict=True):
        try:
            assert sample['id'] == actual['id']
            if sample.get('accept') is False:
                assert 'error' in actual and any(s in actual['error'].lower() for s in ['precision', 'represent']), actual
                counts['precision'] += 1
                continue
            assert 'error' not in actual, actual
            corners, length, normal = expected(sample)
            assert len(actual['ink']) == 1
            points = [tuple(D(p[k]) for k in ('x', 'y')) for p in actual['ink'][0]]
            assert len(points) == len(corners)
            for corner in corners:
                nearest = min(range(len(points)), key=lambda i: sum(abs(points[i][k]-corner['point'][k]) for k in range(2)))
                point = points.pop(nearest)
                for axis in range(2):
                    displacement = point[axis] - corner['center'][axis]
                    target = corner['offset'][axis]
                    if target == 0:
                        assert displacement == 0, ('zero normal', displacement)
                    else:
                        error = abs((displacement-target)/target)
                        maximum = max(maximum,error)
                        assert error < Decimal(2)**-24, ('normal component', str(error))
                    counts['capComponents'] += 1
            for key, axis, choose in [('minX',0,min),('maxX',0,max),('minY',1,min),('maxY',1,max)]:
                target = choose(p['point'][axis] for p in corners)
                feature = max(D(sample['width']['start']), D(sample['width']['end']))
                assert abs(D(actual['bounds'][key])-target) <= feature * Decimal(2)**-24
                counts['bounds'] += 1
            assert len(actual['outline']) == 1 and actual['outline'][0]['kind'] == 'width-ink'
            assert actual['outline'][0]['patches'] == [{'kind': 'polygon', 'points': points} for points in actual['ink']]
            if 'inside' in sample:
                assert actual['inside'] == ['p'], actual['inside']
                assert actual['outside'] == [], actual['outside']
                counts['insideSelections'] += 1
                counts['outsideSelections'] += 1
                counts['regularStrips'] += 1
            else:
                counts['precision'] += 1
        except Exception as error:
            failures.append({'id': sample['id'], 'error': repr(error)})
after = hashes()
if before != after:
    failures.append({'id':'source-stability','error':'Application source changed during this run; repeat after freeze.'})
print(json.dumps({'method':__doc__,'passed':counts,'failed':len(failures),'failures':failures,
                  'maxRelativeNormalError':format(maximum,'.8E'),'sourceStable':before==after,'sourceFiles':before},indent=2))
raise SystemExit(bool(failures))
