"""Independent Decimal Cox basis checks for native rational spline geometry.

The producer uses a homogeneous de Boor recurrence. This verifier instead sums
independently constructed Cox basis functions over the original binary64 knots,
weights and control coordinates. It is bounded evidence, not full CAD parity.
"""
from decimal import Decimal as D, localcontext
from functools import lru_cache
from pathlib import Path
import hashlib
import json
import math
import os
import subprocess

ROOT = Path(__file__).resolve().parents[1]


def p(x, y):
    return {'x': float(x), 'y': float(y)}


def cases():
    result = []

    def add(name, points, degree, knots, weights=None, form='open', parameters=None):
        low, high = (knots[0], knots[-1]) if form == 'periodic' else (knots[degree], knots[len(points)])
        if parameters is None:
            parameters = sorted(set(float(D(low)+(D(high)-D(low))*D(i)/8) for i in range(9)))
        result.append({'id': name, 'points': points, 'degree': degree,
                       'options': {'knots': knots, 'weights': weights or [1.]*len(points), 'form': form},
                       'parameters': parameters,
                       'sideParameters': sorted(set(k for k in knots if low < k < high and knots.count(k) > 1))})

    for scale in [2.**-40, 1., 2.**40]:
        for translated in [False, True]:
            for reverse in [False, True]:
                points = [p((x+(3 if translated else 0))*scale, (y+(5 if translated else 0))*scale)
                          for x, y in [(1, 0), (1, 1), (0, 1)]]
                if reverse:
                    points.reverse()
                add(f'quarter_{len(result)}', points, 2, [0., 0., 0., 1., 1., 1.], [1., math.sqrt(.5), 1.])
    for mass in [2., 1e308, 1e-308]:
        add(f'finite_homogeneous_{mass}', [p(1e308, 0), p(0, 1)], 1, [0., 0., 1., 1.], [mass, mass])
    add('translated_derivatives', [p(1e16+x,y) for x,y in [(0,0),(2,1),(8,1),(10,0)]], 3, [0.,0.,0.,0.,1.,1.,1.,1.])
    add('finite_wide_knot_domain', [p(0, 0), p(1, 2)], 1, [-1e308, -1e308, 1e308, 1e308])
    knot = .99999999995
    add('narrow_final_span', [p(0, 0), p(1, 0), p(.2, 0)], 1, [0., 0., knot, 1., 1.],
        parameters=[0., .5, .99999999993, knot, math.nextafter(knot, 1.), 1.])
    for degree in [1, 2, 3, 10, 25]:
        points = [p(i/degree, (-1)**i*(i+1)/degree) for i in range(degree+1)]
        add(f'bernstein_degree_{degree}', points, degree, [0.]*(degree+1)+[1.]*(degree+1),
            [1.+i/10 for i in range(degree+1)])
    for degree in [2, 3]:
        count = 2*degree+1
        add(f'kink_degree_{degree}', [p(i, (i%3)-1) for i in range(count)], degree,
            [0.]*(degree+1)+[.5]*degree+[1.]*(degree+1),
            parameters=[0., .25, math.nextafter(.5, 0.), .5, math.nextafter(.5, 1.), .75, 1.])
    add('nonuniform_cubic', [p(i, (i*i)%5) for i in range(6)], 3,
        [0., 0., 0., 0., .2, .8, 1., 1., 1., 1.], [1., 2., .5, 3., 1., 2.])
    for degree in [2, 3, 10]:
        for knots in [[0., 1., 2., 3., 4.], [-1e308, -5e307, 0., 5e307, 1e308]]:
            add(f'periodic_{len(result)}', [p(0, 0), p(3, 0), p(2, 4), p(-1, 2)], degree,
                knots, [1., 2., 1., .5], 'periodic')
    return result


def rational(sample, parameter, side='right'):
    degree = sample['degree']
    points = [tuple(D(point[axis]) for axis in ('x', 'y')) for point in sample['points']]
    weights = list(map(D, sample['options']['weights']))
    knots = list(map(D, sample['options']['knots']))
    if sample['options']['form'] == 'periodic':
        count = len(points)
        cycle = knots[-1]-knots[0]
        knots = [knots[i % count]+(i//count)*cycle for i in range(-degree, count+degree+1)]
        points = [points[i % count] for i in range(count+degree)]
        weights = [weights[i % count] for i in range(count+degree)]
    count = len(points)
    u = D(parameter)
    end = knots[count]

    @lru_cache(None)
    def basis(i, level):
        if level == 0:
            # Domain end is a left limit, including unclamped periodic knots.
            if u == end:
                return D(int(knots[i] < u <= knots[i+1]))
            return D(int(knots[i] < u <= knots[i+1])) if side == 'left' else D(int(knots[i] <= u < knots[i+1]))
        first = knots[i+level]-knots[i]
        last = knots[i+level+1]-knots[i+1]
        return ((u-knots[i])*basis(i, level-1)/first if first else D(0)) + \
               ((knots[i+level+1]-u)*basis(i+1, level-1)/last if last else D(0))

    @lru_cache(None)
    def differential(i, level, order):
        if order == 0:
            return basis(i, level)
        if level == 0:
            return D(0)
        first = knots[i+level]-knots[i]
        last = knots[i+level+1]-knots[i+1]
        return (D(level)*differential(i, level-1, order-1)/first if first else D(0)) - \
               (D(level)*differential(i+1, level-1, order-1)/last if last else D(0))

    masses = [[differential(i, degree, order)*weights[i] for i in range(count)] for order in range(3)]
    denominators = [sum(row) for row in masses]
    assert denominators[0] > 0
    numerators = [tuple(sum(mass*point[axis] for mass, point in zip(row, points)) for axis in range(2)) for row in masses]
    value = tuple(n/denominators[0] for n in numerators[0])
    first = tuple((numerators[1][axis]-value[axis]*denominators[1])/denominators[0] for axis in range(2))
    second = tuple((numerators[2][axis]-2*first[axis]*denominators[1]-value[axis]*denominators[2])/denominators[0] for axis in range(2))
    return value, first, second



JS = r'''
import {readFileSync} from 'node:fs';
import {createControlSpline,splinePoint,splineJet,splineDomain,splineSpans} from './src/spline.ts';
const cases=JSON.parse(readFileSync(0,'utf8'));
console.log(JSON.stringify(cases.map(sample=>{
 const source=JSON.stringify(sample);
 try {
  const spline=createControlSpline(sample.points,sample.degree,sample.options);
  const points=sample.parameters.map(t=>splinePoint(spline,t));
  const jets=sample.parameters.map(t=>splineJet(spline,t));
  const sides=sample.sideParameters.map(t=>({parameter:t,left:splineJet(spline,t,'left'),right:splineJet(spline,t,'right')}));
  return {id:sample.id,points,jets,sides,domain:splineDomain(spline),spans:splineSpans(spline),
          inputUnchanged:JSON.stringify(sample)===source};
 }catch(error){return {id:sample.id,error:String(error)};}
})));
'''


def source_hashes():
    paths = ['src/spline.ts', 'src/spline-fit.ts', 'src/analytic.ts']
    return {path: hashlib.sha256((ROOT/path).read_bytes()).hexdigest() for path in paths}


if __name__ == '__main__':
    with localcontext() as context:
        context.prec = 220
        samples = cases()
        before = source_hashes()
        run = subprocess.run([os.environ.get('CAD_NODE', 'node'), '--experimental-strip-types', '--input-type=module', '--eval', JS],
                             cwd=ROOT, input=json.dumps(samples), text=True, capture_output=True, check=True)
        actual = json.loads(run.stdout)
        failures, counts = [], {'curves': 0, 'coordinates': 0, 'derivativeCoordinates': 0, 'sidedKnotCoordinates': 0, 'periodicSeams': 0}
        for sample, output in zip(samples, actual, strict=True):
            try:
                assert 'error' not in output, output
                assert output['inputUnchanged'], output
                for parameter, point, jet in zip(sample['parameters'], output['points'], output['jets'], strict=True):
                    expected, first, second = rational(sample, parameter)
                    for axis, value in zip(('x', 'y'), expected):
                        # Componentwise forward-error allowance: a large X never
                        # grants an unrelated tolerance to a small Y coordinate.
                        scale = max(abs(D(point[axis])) for point in sample['points'])
                        allowance = scale*D('2e-14')+D(math.ulp(float(value)))*32
                        assert abs(D(point[axis])-value) <= allowance, (parameter, axis, point[axis], str(value))
                        counts['coordinates'] += 1
                    domain = output['domain']
                    span = D(domain[1])-D(domain[0])
                    for order, expected_derivative, name in [(1,first,'first'),(2,second,'second')]:
                        for axis, value in zip(('x','y'),expected_derivative):
                            coordinates = [D(point[axis]) for point in sample['points']]
                            variation = max(coordinates)-min(coordinates)
                            allowance = variation/span**order*D('2e-12')+D(math.ulp(float(value)))*128
                            assert abs(D(jet[name][axis])-value) <= allowance, ('derivative',order,parameter,axis,jet[name][axis],str(value))
                            counts['derivativeCoordinates'] += 1
                for pair in output['sides']:
                    for side in ('left','right'):
                        for order, expected_values in enumerate(rational(sample, pair['parameter'], side)):
                            name = ['point','first','second'][order]
                            for axis, expected_value in zip(('x','y'),expected_values):
                                coordinates = [D(point[axis]) for point in sample['points']]
                                scale = max(map(abs,coordinates)) if order == 0 else max(coordinates)-min(coordinates)
                                span = D(output['domain'][1])-D(output['domain'][0])
                                allowance = scale/span**order*D('2e-12')+D(math.ulp(float(expected_value)))*128
                                assert abs(D(pair[side][name][axis])-expected_value) <= allowance, ('sided knot',side,order,axis)
                                counts['sidedKnotCoordinates'] += 1
                if sample['options']['form'] == 'periodic':
                    for axis in ('x', 'y'):
                        first, last = output['points'][0][axis], output['points'][-1][axis]
                        assert abs(first-last) <= max(math.ulp(first), math.ulp(last))*32
                    counts['periodicSeams'] += 1
                counts['curves'] += 1
            except Exception as error:
                failures.append({'id': sample['id'], 'error': repr(error)})
        after = source_hashes()
        if after != before:
            failures.append({'id': 'source-stability', 'error': 'Source changed during evaluation; not a final held-source gate.'})
        print(json.dumps({'method': __doc__, 'cases': len(samples), 'passed': counts, 'failures': failures,
                          'sourceStable': before == after, 'sourceFiles': before}, indent=2))
        raise SystemExit(bool(failures))
