"""Independent original-input curved-width bounds and region-selection corpus.

Run with CAD_NODE set to the pinned Node executable. Output is JSON on stdout;
no fixtures or reports are written. Fraction/Decimal construct the reference
circle from authored coordinates and bulge; application geometry is observed
only through History admission, public bounds and region selection.
"""
from decimal import Decimal, localcontext
from fractions import Fraction
from pathlib import Path
import hashlib
import json
import math
import os
import subprocess

ROOT = Path(__file__).resolve().parents[1]
D = Decimal.from_float


def atan_series(x):
    term = total = x
    squared = x*x
    for n in range(1, 1000):
        term *= -squared
        updated = total + term/(2*n+1)
        if updated == total:
            return total
        total = updated
    raise AssertionError('atan reference did not converge')


def atan(x):
    sign = -1 if x < 0 else 1
    x = abs(x)
    if x > 1:
        return sign*(PI/2-atan(1/x))
    multiplier = 1
    while x > Decimal('0.125'):
        x = x/(1+(1+x*x).sqrt())
        multiplier *= 2
    return sign*multiplier*atan_series(x)


def atan2(y, x):
    if x == 0:
        return PI/2 if y > 0 else -PI/2
    angle = atan(y/x)
    return angle if x > 0 else angle + (PI if y >= 0 else -PI)


def sincos(x):
    x %= 2*PI
    if x > PI:
        x -= 2*PI
    sine, cosine = x, Decimal(1)
    st, ct = sine, cosine
    for n in range(1, 1000):
        st *= -x*x/((2*n)*(2*n+1))
        ct *= -x*x/((2*n-1)*(2*n))
        a, b = sine+st, cosine+ct
        if a == sine and b == cosine:
            return sine, cosine
        sine, cosine = a, b
    raise AssertionError('trigonometric reference did not converge')


def delta(a, b):
    value = Fraction(b)-Fraction(a)
    return Decimal(value.numerator)/Decimal(value.denominator)


def reference(sample):
    start, end = sample['start'], sample['end']
    dx, dy = (delta(start[k], end[k]) for k in ('x', 'y'))
    length = (dx*dx+dy*dy).sqrt()
    bulge = D(sample['bulge'])
    middle = tuple((D(start[k])+D(end[k]))/2 for k in ('x', 'y'))
    center = (middle[0]-dy*(1/bulge-bulge)/4,
              middle[1]+dx*(1/bulge-bulge)/4)
    radius = length*(abs(bulge)+1/abs(bulge))/4
    angle = atan2(D(start['y'])-center[1], D(start['x'])-center[0])
    sweep = 4*atan(bulge)
    h0, h1 = (D(sample['width'][k])/2 for k in ('start', 'end'))

    def point(t, side):
        t = D(float(t))
        sine, cosine = sincos(angle+sweep*t)
        radial = radius+side*(h0+(h1-h0)*t)
        return (center[0]+radial*cosine, center[1]+radial*sine)

    candidates = []
    for side in (-1, 1):
        candidates.extend([point(0, side), point(1, side)])
        # Derivative direction advances monotonically, at <= 2*abs(sweep).
        # 64 brackets therefore cannot skip two adjacent axis extrema. Solve
        # dimensionless derivatives in binary64, then evaluate original-input
        # Decimal geometry at the converged parameters. The extrema location
        # error enters the coordinate bound at second order.
        a = float(1+side*h0/radius)
        slope = float(side*(h1-h0)/radius)
        theta, omega = float(angle), float(sweep)
        for axis in (0, 1):
            def derivative(t):
                s, c = math.sin(theta+omega*t), math.cos(theta+omega*t)
                r = a+slope*t
                return slope*c-omega*r*s if axis == 0 else slope*s+omega*r*c
            for i in range(64):
                left, right = i/64, (i+1)/64
                fl, fr = derivative(left), derivative(right)
                if fl == 0:
                    candidates.append(point(left, side))
                if fl*fr >= 0:
                    continue
                for _ in range(56):
                    t = (left+right)/2
                    if t == left or t == right:
                        break
                    fm = derivative(t)
                    if (fm < 0) == (fl < 0):
                        left, fl = t, fm
                    else:
                        right = t
                candidates.append(point((left+right)/2, side))
    expected = {key: choose(q[axis] for q in candidates) for key, axis, choose in
                [('minX', 0, min), ('maxX', 0, max), ('minY', 1, min), ('maxY', 1, max)]}
    half = (h0+h1)/2
    sine, cosine = sincos(angle+sweep/2)
    inside = (center[0]+(radius+half/2)*cosine, center[1]+(radius+half/2)*sine)
    epsilon = min(length, half)/10000

    def box(point):
        return [{'x': float(point[0]-epsilon), 'y': float(point[1]-epsilon)},
                {'x': float(point[0]+epsilon), 'y': float(point[1]+epsilon)}]
    sample['inside'] = box(inside)
    sample['outside'] = box((expected['maxX']+length, expected['maxY']+length))
    if max(h0, h1) < radius:
        sample['hole'] = box(center)
    margin = length/100
    sample['window'] = [{'x': float(expected['minX']-margin), 'y': float(expected['minY']-margin)},
                        {'x': float(expected['maxX']+margin), 'y': float(expected['maxY']+margin)}]
    rails = []
    sample['queryTimes'] = [.125, .25, .5, .75, .875]
    for t in sample['queryTimes']:
        centerline = point(t, 0)
        for side in (-1, 1):
            target = point(t, side)
            rails.append({'t': t, 'side': side, 'target': target, 'centerline': centerline,
                          'offset': tuple(target[k]-centerline[k] for k in (0, 1))})
    return expected, max(length, h0, h1), rails


with localcontext() as ctx:
    ctx.prec = 100
    PI = 16*atan_series(Decimal(1)/5)-4*atan_series(Decimal(1)/239)
    samples, references = [], []
    for tag, scale, ox, oy in [('unit', 1., 0., 0.), ('small', 2.**-80, 0., 0.),
                              ('large', 2.**80, 0., 0.), ('translated', 1., 1e6, -2e6)]:
        for bulge in [.25, -.25, .5, -.5, 1., -1., 2., -2.]:
            for w0, w1 in [(2, 2), (2, 6), (0, 20), (24, 4)]:
                sample = {'id': f'{tag}_{bulge}_{w0}_{w1}',
                          'start': {'x': ox+3*scale, 'y': oy-2*scale},
                          'end': {'x': ox+13*scale, 'y': oy+4*scale},
                          'bulge': bulge, 'width': {'start': w0*scale, 'end': w1*scale}}
                references.append(reference(sample))
                samples.append(sample)
                if tag in ('unit', 'translated'):
                    reverse = {'id': sample['id']+'_reverse', 'start': sample['end'],
                               'end': sample['start'], 'bulge': -bulge,
                               'width': {'start': w1*scale, 'end': w0*scale}}
                    reversed_reference = reference(reverse)
                    for key, bound in references[-1][0].items():
                        assert abs(bound-reversed_reference[0][key]) < Decimal('1e-20')
                    references.append(reversed_reference)
                    samples.append(reverse)
    for bulge, chord in [(1., 10.), (-1., 10.), (2., 8.), (-2., 8.)]:
        for w0, w1 in [(10., 10.), (0., 20.), (20., 0.), (12., 12.)]:
            sample = {'id': f'exact_radius5_{bulge}_{w0}_{w1}',
                      'start': {'x': 0., 'y': 0.}, 'end': {'x': chord, 'y': 0.},
                      'bulge': bulge, 'width': {'start': w0, 'end': w1}}
            references.append(reference(sample))
            samples.append(sample)
            if abs(bulge) == 1 and w0 == w1:
                # Independent closed-form semicircular annulus/sector bound.
                expected = {'minX': -w0/2, 'maxX': 10+w0/2,
                            'minY': -5-w0/2 if bulge > 0 else min(0, 5-w0/2),
                            'maxY': max(0, w0/2-5) if bulge > 0 else 5+w0/2}
                for key, value in expected.items():
                    assert abs(references[-1][0][key]-D(value)) < Decimal('1e-20')
    for label, start, end, bulge, width, accept in [
        ('ordinary_pointer_quarter', (10.000000291337262, 2.0000000728343155),
         (15.000000291337262, 7.0000000728343155), math.tan(math.pi/8), 6., True),
        ('semicircle_origin_control', (0., 0.), (10., 0.), 1., 2., True),
        ('semicircle_lost_cap', (1e16, 0.), (1e16+10, 0.), 1., 2., False),
    ]:
        sample = {'id': label, 'start': dict(zip(('x', 'y'), start)),
                  'end': dict(zip(('x', 'y'), end)), 'bulge': bulge,
                  'width': {'start': width, 'end': width}, 'accept': accept}
        references.append(reference(sample))
        samples.append(sample)
    for offset in [0., 1e6]:
        for bulge in [2.**-40, -2.**-40]:
            for w0, w1 in [(.001, .001), (.001, .003)]:
                sample = {'id': f'shallow_{offset}_{bulge}_{w0}_{w1}',
                          'start': {'x': offset, 'y': 0.}, 'end': {'x': offset+1, 'y': 0.},
                          'bulge': bulge, 'width': {'start': w0, 'end': w1},
                          'componentErrorPolicy': 'halfwidth_absolute'}
                references.append(reference(sample))
                samples.append(sample)

sources = sorted(set(ROOT.glob('src/polyline*.ts')) | {ROOT/'src/cad.ts', ROOT/'src/geometry.ts',
                 ROOT/'src/selection.ts', ROOT/'src/analytic.ts'})
def hashes():
    return {str(p.relative_to(ROOT)): hashlib.sha256(p.read_bytes()).hexdigest() for p in sources}

before = hashes()
js = '''
import {readFileSync} from 'node:fs';
import {History,bounds} from './src/cad.ts';
import {selectInRegion} from './src/selection.ts';
import {polylineWidthInk} from './src/polyline-width.ts';
import {widthRailPoint} from './src/polyline-width-curve.ts';
const samples=JSON.parse(readFileSync(0,'utf8'));
console.log(JSON.stringify(samples.map(s=>{const h=new History(),before=h.document,revision=h.revision;try{
 h.execute({type:'add',entity:{kind:'polyline',id:'p',layerId:'0',closed:false,
 vertices:[{point:s.start,bulge:s.bulge,width:s.width},{point:s.end,bulge:0}]}});
 const region=(key,mode='crossing')=>s[key]?selectInRegion(h.document,...s[key],mode):undefined;
 const rails=polylineWidthInk(h.document.entities[0]).flatMap(p=>p.kind==='radial'?
 [p.outer,...(p.inner?[p.inner]:[])].flatMap(r=>s.queryTimes.filter(t=>t>=r.start&&t<=r.end)
 .map(t=>({t,side:r.side==='outer'?1:-1,point:widthRailPoint(r,t)}))):[]);
 return {id:s.id,bounds:bounds(h.document.entities),inside:region('inside'),outside:region('outside'),
 hole:region('hole'),window:region('window','window'),rails};
}catch(e){return {id:s.id,error:String(e),unchanged:h.document===before&&h.revision===revision};}})));
'''
result = subprocess.run([os.environ.get('CAD_NODE', 'node'), '--experimental-strip-types', '--input-type=module', '--eval', js],
                        cwd=ROOT, input=json.dumps(samples), text=True, capture_output=True, check=True)
actuals = json.loads(result.stdout)
failures = []
counts = {'curves': 0, 'bounds': 0, 'railComponents': 0, 'inside': 0, 'outside': 0, 'hole': 0, 'window': 0, 'precisionRefusals': 0}
for sample, (expected, feature, rails), actual in zip(samples, references, actuals, strict=True):
    try:
        assert actual['id'] == sample['id']
        if sample.get('accept') is False:
            assert 'error' in actual and any(s in actual['error'].lower() for s in ('width', 'precision', 'represent')), actual
            assert actual['unchanged'] is True
            counts['precisionRefusals'] += 1
            continue
        assert 'error' not in actual, actual.get('error')
        for key, target in expected.items():
            error = abs(D(actual['bounds'][key])-target)/feature
            assert error < Decimal(2)**-24, (key, str(error), actual['bounds'][key], str(target))
            counts['bounds'] += 1
        for rail in rails:
            observations = [r for r in actual['rails'] if r['t'] == rail['t'] and r['side'] == rail['side']]
            # At exact h=R the inner rail degenerates to a center point, and
            # the geometry owner may omit that zero-length boundary entirely.
            if not observations:
                assert rail['side'] == -1
                # Missing nondegenerate inner rails must not become a pass.
                same_inner = [r['target'] for r in rails if r['side'] == -1]
                assert max(q[0] for q in same_inner)-min(q[0] for q in same_inner) < feature*Decimal('1e-80')
                assert max(q[1] for q in same_inner)-min(q[1] for q in same_inner) < feature*Decimal('1e-80')
                continue
            for observation in observations:
                for axis, key in enumerate(('x', 'y')):
                    error = abs(D(observation['point'][key])-rail['target'][axis])
                    tolerance = max(abs(rail['offset'][axis])*Decimal(2)**-24, feature*Decimal('1e-80'))
                    if sample.get('componentErrorPolicy') == 'halfwidth_absolute':
                        # Near-cardinal curved rails use the published error
                        # budget relative to local halfwidth, not a vanishing
                        # individual normal component. Other corpus cases
                        # deliberately retain the stronger relative check.
                        t = D(rail['t'])
                        half = (D(sample['width']['start'])*(1-t)+D(sample['width']['end'])*t)/2
                        tolerance = half*Decimal(2)**-26
                    assert error <= tolerance, ('rail component', rail['t'], rail['side'], key, str(error), str(tolerance))
                    counts['railComponents'] += 1
        for key, expected_ids in [('inside', ['p']), ('outside', []), ('hole', []), ('window', ['p'])]:
            if key in sample:
                assert actual[key] == expected_ids, (key, actual[key])
                counts[key] += 1
        counts['curves'] += 1
    except Exception as error:
        failures.append({'id': sample['id'], 'error': repr(error)})
after = hashes()
if before != after:
    failures.append({'id': 'source-stability', 'error': 'Source changed during run; repeat after freeze.'})
print(json.dumps({'method': __doc__, 'passed': counts, 'failed': len(failures), 'failures': failures,
                  'sourceStable': before == after, 'sourceFiles': before}, indent=2))
raise SystemExit(bool(failures))
