"""Independent chord/bulge point and projection controls for shared curve geometry.

Decimal180 circular supports and algebraic quarter-sweep rotations derive the
reference directly from original binary64 values. Rounded world points do not
serve as intermediate origins. This covers the shallow-curve admission defect
exposed by Offset and samples the shared native, projection and bounds paths.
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
SAMPLES, TARGETS = [], []


def p(x, y):
    return {'x': float(x), 'y': float(y)}


def reference(a, z, b):
    ax, ay, zx, zy, b = D(a['x']), D(a['y']), D(z['x']), D(z['y']), D(b)
    dx, dy = zx-ax, zy-ay
    cx, cy = (ax+zx)/2-dy*(1-b*b)/(4*b), (ay+zy)/2+dx*(1-b*b)/(4*b)
    root = (1+b*b).sqrt()
    rotations = [(D(1), D(0)), (1/root, b/root), ((1-b*b)/(1+b*b), 2*b/(1+b*b)),
                 ((1-3*b*b)/(root**3), (3*b-b**3)/(root**3))]
    values = [(cx+(ax-cx)*c-(ay-cy)*s, cy+(ax-cx)*s+(ay-cy)*c) for c, s in rotations]
    values.append((zx, zy))
    length = (dx*dx+dy*dy).sqrt()
    radius = length*(1+b*b)/(4*abs(b))
    return values, (cx, cy, radius), length


def generate():
    for scale, origin, direction, b in itertools.product(
            [2.**-30, 1., 2.**30], [(0., 0.), (3., 5.)], [(10., 0.), (6., 8.)],
            [1e-9, -1e-9, 2.**-80, -2.**-80, .25, -.25, 1., -1., 2., -2.]):
        a, z = p(origin[0]*scale, origin[1]*scale), p((origin[0]+direction[0])*scale, (origin[1]+direction[1])*scale)
        values, circle, chord = reference(a, z, b)
        cx, cy, radius = circle
        picks = [p(x+(x-cx)/radius*chord/D(10), y+(y-cy)/radius*chord/D(10)) for x, y in values[1:4]]
        SAMPLES.append({'id': f'curve_{len(SAMPLES)}', 'start': a, 'end': z, 'bulge': b, 'picks': picks})
        TARGETS.append({'points': values, 'chord': chord, 'circle': circle})


def hashes():
    names = ['src/polyline.ts', 'src/curve-projection.ts', 'src/analytic.ts', 'src/cad.ts', 'src/geometry.ts', 'src/selection.ts']
    return {name: hashlib.sha256((ROOT/name).read_bytes()).hexdigest() for name in names}


JS = r'''
import {readFileSync} from 'node:fs';
import {polylineSegments,polylineArcPoint} from './src/polyline.ts';
import {projectFiniteEdge} from './src/curve-projection.ts';
import {History,serializeDocument,parseDocument,bounds} from './src/cad.ts';
import {shapeSnapCandidates} from './src/geometry.ts';
const cases=JSON.parse(readFileSync(0,'utf8'));
console.log(JSON.stringify(cases.map(s=>{try{
 const entity={kind:'polyline',id:'curve',layerId:'0',closed:false,vertices:[{point:s.start,bulge:s.bulge},{point:s.end,bulge:0}]};
 const h=new History();h.execute({type:'add-many',entities:[entity]});
 const edge=polylineSegments(h.document.entities[0])[0];
 const output=[0,.25,.5,.75,1].map(t=>polylineArcPoint(edge,t));
 const projections=s.picks.map(p=>projectFiniteEdge(edge,p));
 const roundtrip=parseDocument(serializeDocument(h.document));
 return {id:s.id,output,projections,native:JSON.stringify(roundtrip)===JSON.stringify(h.document),
  bulge:roundtrip.entities[0].vertices[0].bulge,bounds:bounds(h.document.entities),snaps:shapeSnapCandidates(entity)};
}catch(e){return{id:s.id,error:String(e)}}})));
'''

with localcontext() as ctx:
    ctx.prec = 180
    generate()
    before = hashes()
    run = subprocess.run([os.environ.get('CAD_NODE', 'node'), '--experimental-strip-types', '--input-type=module', '--eval', JS],
                         cwd=ROOT, input=json.dumps(SAMPLES), text=True, capture_output=True)
    if run.returncode:
        raise RuntimeError(run.stderr)
    outputs = json.loads(run.stdout)
    counts = {'curves': 0, 'pointCoordinates': 0, 'inverseProjections': 0, 'native': 0, 'bounds': 0}
    failures = []
    for sample, target, output in zip(SAMPLES, TARGETS, outputs, strict=True):
        try:
            assert output['id'] == sample['id'] and 'error' not in output, output
            assert output['native'] and output['bulge'] == sample['bulge'], output
            for actual, expected in zip(output['output'], target['points'], strict=True):
                for axis, value in zip(('x', 'y'), expected, strict=True):
                    got = actual[axis]
                    tolerance = D(math.ulp(got))*3 + target['chord']*D('2e-15')
                    assert abs(D(got)-value) <= tolerance, ('point', axis, got, str(value), str(tolerance))
                    counts['pointCoordinates'] += 1
            for options, parameter in zip(output['projections'], [.25, .5, .75], strict=True):
                assert len(options) == 1 and not options[0]['ambiguous'], options
                assert abs(options[0]['parameter']-parameter) < 2e-14, ('projection', options, parameter)
                counts['inverseProjections'] += 1
            cx, cy, radius = target['circle']
            a, z = target['points'][0], target['points'][-1]
            first, last = (a[0]-cx, a[1]-cy), (z[0]-cx, z[1]-cy)
            sign = 1 if sample['bulge'] > 0 else -1
            extrema = [a, z]
            for radial in [(radius, D(0)), (D(0), radius), (-radius, D(0)), (D(0), -radius)]:
                after = (first[0]*radial[1]-first[1]*radial[0])*sign >= 0
                before_end = (radial[0]*last[1]-radial[1]*last[0])*sign >= 0
                if (after or before_end) if abs(sample['bulge']) > 1 else (after and before_end):
                    extrema.append((cx+radial[0], cy+radial[1]))
            for key, axis, reduce in [('minX', 0, min), ('maxX', 0, max), ('minY', 1, min), ('maxY', 1, max)]:
                expected = reduce(v[axis] for v in extrema)
                got = output['bounds'][key]
                assert abs(D(got)-expected) <= D(math.ulp(got))*3 + target['chord']*D('2e-15'), ('bounds', key, got, str(expected))
                counts['bounds'] += 1
            midpoint = next(v['point'] for v in output['snaps'] if v['mode'] == 'midpoint')
            assert midpoint == output['output'][2], 'snap projection must share source midpoint'
            counts['curves'] += 1
            counts['native'] += 1
        except Exception as error:
            failures.append({'id': sample['id'], 'error': repr(error)})
    after = hashes()
    if before != after:
        failures.append({'id': 'source-stability', 'error': 'Source changed during run; repeat after freeze.'})
    print(json.dumps({'method': __doc__, 'cases': len(SAMPLES), 'passed': counts, 'failed': len(failures), 'failures': failures,
                      'sourceStable': before == after, 'sourceFiles': before}, indent=2))
    raise SystemExit(bool(failures))
