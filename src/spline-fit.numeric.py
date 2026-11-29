"""Independent piecewise-polynomial constraints for authored cubic spline fits.

This verifier solves all segment coefficients by dense Decimal elimination;
the producer solves curvatures using tridiagonal/cyclic systems. Returned NURBS
are evaluated by the independent Cox oracle, never the application's evaluator.
"""
from decimal import Decimal as D, localcontext
from pathlib import Path
import hashlib
import json
import math
import os
import runpy
import subprocess

ROOT = Path(__file__).resolve().parents[1]
rational = runpy.run_path(str(ROOT / 'src/spline.numeric.py'))['rational']


def definition(spline):
    return {'points': spline['controlPoints'], 'degree': spline['degree'],
            'options': {key: spline[key] for key in ['knots', 'weights', 'form']}}


def parameters(fit, closed):
    points = fit['points'] + (fit['points'][:1] if closed else [])
    chords = [(sum((D(b[axis])-D(a[axis]))**2 for axis in ['x', 'y'])).sqrt()
              for a, b in zip(points, points[1:])]
    lengths = ([D(1)]*len(chords) if fit['parameterization'] == 'uniform'
               else [x.sqrt() for x in chords] if fit['parameterization'] == 'centripetal' else chords)
    total = sum(lengths)
    result = [D(0)]
    for length in lengths:
        result.append(result[-1]+length/total)
    result[-1] = D(1)
    return result


def solve(rows):
    """Independent full coefficient system with partial pivoting."""
    size = len(rows)
    assert all(len(row) == size+1 for row in rows)
    for col in range(size):
        pivot = max(range(col, size), key=lambda i: abs(rows[i][col]))
        rows[col], rows[pivot] = rows[pivot], rows[col]
        denominator = rows[col][col]
        assert denominator, ('singular independent constraints', col)
        rows[col] = [x/denominator for x in rows[col]]
        for i in range(size):
            if i != col:
                factor = rows[i][col]
                rows[i] = [x-factor*y for x, y in zip(rows[i], rows[col])]
    return [row[-1] for row in rows]


def polynomials(fit, form):
    closed = form != 'open'
    points = fit['points'] + (fit['points'][:1] if closed else [])
    sites = parameters(fit, closed)
    spans = len(sites)-1
    h = [b-a for a, b in zip(sites, sites[1:])]
    kinks = set(fit.get('kinks', []))

    def term(span, t, order):
        row = [D(0)]*(4*spans)
        for power in range(order, 4):
            coefficient = math.factorial(power)//math.factorial(power-order)
            row[4*span+power] = D(coefficient)*(t**(power-order) if power != order else D(1))/h[span]**order
        return row

    def slope_magnitude(span):
        return sum((D(points[span+1][a])-D(points[span][a]))**2 for a in ['x','y']).sqrt()/h[span]

    coefficients = []
    for axis in ['x', 'y']:
        rows = []
        def add(row, value=0):
            rows.append(row+[D(value)])
        def tangent(span, end, direction, magnitude=None):
            if direction is None:
                add(term(span, D(end), 2))
            else:
                norm = sum(D(direction[a])**2 for a in ['x','y']).sqrt()
                add(term(span, D(end), 1), D(direction[axis])/norm*(magnitude or slope_magnitude(span)))
        for i in range(spans):
            add(term(i, D(0), 0), D(points[i][axis]))
            add(term(i, D(1), 0), D(points[i+1][axis]))
        for i in range(1, spans):
            if i in kinks:
                add(term(i-1, D(1), 2)); add(term(i, D(0), 2))
            else:
                for order in [1, 2]:
                    add([a-b for a,b in zip(term(i-1,D(1),order),term(i,D(0),order))])
        seam = fit.get('seamTangent')
        if seam:
            speed = min(slope_magnitude(0), slope_magnitude(spans-1))
            tangent(0, 0, seam, speed); tangent(spans-1, 1, seam, speed)
        elif form == 'periodic' and 0 not in kinks:
            for order in [1, 2]:
                add([a-b for a,b in zip(term(spans-1,D(1),order),term(0,D(0),order))])
        else:
            tangent(0, 0, fit.get('startTangent'))
            tangent(spans-1, 1, fit.get('endTangent'))
        coefficients.append(solve(rows))
    return sites, coefficients


def cases():
    points = [{'x':float(x),'y':float(y)} for x,y in [(0,0),(2,4),(9,3),(5,-2),(12,1)]]
    result = []
    for form in ['open','closed','periodic']:
        for method in ['uniform','chord','centripetal']:
            for markers in [[],[1],[1,3]] + ([[0],[0,2]] if form != 'open' else []):
                fit = {'points':points,'parameterization':method,'tolerance':0,'kinks':markers}
                result.append({'id':f'{form}-{method}-{markers}', 'fit':fit,'form':form})
        fit = {'points':points,'parameterization':'uniform','tolerance':0,'kinks':[1]}
        if form == 'open':
            fit.update(startTangent={'x':1,'y':2},endTangent={'x':2,'y':-1})
        else:
            fit['seamTangent'] = {'x':2,'y':1}
        result.append({'id':f'{form}-tangents','fit':fit,'form':form})
    result.append({'id':'straight-marker','fit':{'points':[{'x':i,'y':0} for i in range(5)],
                   'parameterization':'uniform','tolerance':0,'kinks':[2]},'form':'open'})
    for scale, translation in [(2.**-30,0.),(1.,1024.),(2.**30,0.)]:
        result.append({'id':f'scaled-{scale}-{translation}','fit':{
            'points':[{'x':p['x']*scale+translation,'y':p['y']*scale} for p in points],
            'parameterization':'chord','tolerance':0,'kinks':[1,3]},'form':'periodic'})
    for degree in [5,10,25]:
        result.append({'id':f'elevated-open-{degree}','fit':{'points':points,
            'parameterization':'uniform','tolerance':0,'kinks':[1]},'form':'periodic','degree':degree})
    for form in ['open','closed','periodic']:
        for method in ['uniform','chord','centripetal']:
            result.append({'id':f'legacy-sites-absent-{form}-{method}','fit':{
                'points':points[:4],'parameterization':method,'tolerance':0},'form':form,'legacySitesAbsent':True})
    for form in ['open','closed','periodic']:
        result.append({'id':f'tolerance-{form}','fit':{
            'points':[{'x':i,'y':(i%3)*.25} for i in range(9)],
            'parameterization':'uniform','tolerance':10,'kinks':[4]},'form':form,'toleranceOnly':True})
        if form != 'open':
            result.append({'id':f'tolerance-seam-{form}','fit':{
                **result[-1]['fit'],'seamTangent':{'x':1,'y':2}},'form':form,'toleranceOnly':True})
    return result


JS = r'''
import {readFileSync} from 'node:fs';
import {createFitSpline} from './src/spline-fit.ts';
import {planSplineEdit} from './src/spline-edit.ts';
console.log(JSON.stringify(JSON.parse(readFileSync(0,'utf8')).map(c=>{
 try {
  let source=createFitSpline(c.fit,c.form);
  if(c.legacySitesAbsent) {const {sites,...legacy}=source.fit; source={...source,fit:legacy};}
  if(c.degree) source=planSplineEdit(source,{kind:'elevate',degree:c.degree}).spline;
  const reversed=planSplineEdit(source,{kind:'reverse'}).spline;
  const twice=planSplineEdit(reversed,{kind:'reverse'}).spline;
  const opened=c.form==='open'?undefined:planSplineEdit(source,{kind:'open-fit'}).spline;
  return {source,reversed,twice,opened};
 }catch(error){return {error:String(error)}}
})));
'''


def fingerprints():
    return {name:hashlib.sha256((ROOT/name).read_bytes()).hexdigest()
            for name in ['src/spline.ts','src/spline-fit.ts','src/spline-edit.ts','src/analytic.ts']}


def main():
    before = fingerprints()
    samples = cases()
    run = subprocess.run([os.environ.get('CAD_NODE','node'),'--experimental-strip-types','--input-type=module','--eval',JS],
                         cwd=ROOT,input=json.dumps(samples),text=True,capture_output=True,check=True)
    outputs = json.loads(run.stdout)
    counts = {'curves':0,'polynomialCoordinates':0,'reverseCoordinates':0,'openCoordinates':0,'toleranceSites':0,'reducedCurves':0,'seamConstraints':0}
    failures = []
    for sample, output in zip(samples,outputs,strict=True):
        try:
            assert 'error' not in output, output
            sites, coefficients = polynomials(sample['fit'],sample['form'])
            source = definition(output['source'])
            if sample.get('toleranceOnly'):
                stored = output['source']['fit']['sites']
                for index,point in enumerate(sample['fit']['points']):
                    actual = rational(source,D(stored[index]))[0]
                    error = sum((actual[i]-D(point[axis]))**2 for i,axis in enumerate(['x','y'])).sqrt()
                    allowance = D('1e-12') if index in [0,4,len(stored)-1] else D(sample['fit']['tolerance'])
                    assert error <= allowance, ('tolerance',index,str(error))
                    counts['toleranceSites'] += 1
                active = set(source['options']['knots'])
                assert len(active) < len(sites), 'Positive tolerance did not reduce this selected spine'
                counts['reducedCurves'] += 1
            tangent = sample['fit'].get('seamTangent')
            if tangent:
                points = sample['fit']['points']
                speed = min(sum((D(points[1][a])-D(points[0][a]))**2 for a in ['x','y']).sqrt()/sites[1],
                            sum((D(points[-1][a])-D(points[0][a]))**2 for a in ['x','y']).sqrt()/(1-sites[-2]))
                norm = sum(D(tangent[a])**2 for a in ['x','y']).sqrt()
                for u,side in [(D(0),'right'),(D(1),'left')]:
                    actual = rational(source,u,side)[1]
                    for i,axis in enumerate(['x','y']):
                        expected = speed*D(tangent[axis])/norm
                        assert abs(actual[i]-expected)<max(D(1),abs(expected))*D('3e-10'), ('original-seam-speed',side,axis,str(actual[i]),str(expected))
                        counts['seamConstraints'] += 1
            for i,(a,b) in enumerate(zip(sites,sites[1:])):
                # Interior queries avoid comparing opposite sides after binary64
                # rounding of an irrational parameter. Sided knot checks follow.
                for f in [D('0.125'),D('.5'),D('.875')]:
                    u = a+(b-a)*f
                    actual = rational(source,u)
                    reverse = rational(definition(output['reversed']),1-u)
                    twice = rational(definition(output['twice']),u)
                    opened = rational(definition(output['opened']),u) if output.get('opened') and i < len(sites)-2 else None
                    for order in range(3):
                        for axis in range(2):
                            c = coefficients[axis][4*i:4*i+4]
                            expected = sum(c[k]*D(math.factorial(k)//math.factorial(k-order))*f**(k-order)
                                           for k in range(order,4))/(b-a)**order
                            coordinates = [D(p[['x','y'][axis]]) for p in sample['fit']['points']]
                            # Condition each axis by its own geometric variation,
                            # not an absolute world-unit floor or translated origin.
                            allowance = (max(coordinates)-min(coordinates))/(b-a)**order*D('5e-12') + D(math.ulp(float(expected)))*64
                            if not sample.get('toleranceOnly'):
                                assert abs(actual[order][axis]-expected)<allowance, ('polynomial',i,str(u),order,axis,str(actual[order][axis]),str(expected))
                                counts['polynomialCoordinates'] += 1
                            assert abs(reverse[order][axis]*(-1)**order-actual[order][axis])<allowance, ('reverse',i,order,axis)
                            assert abs(twice[order][axis]-actual[order][axis])<allowance, ('double-reverse',i,order,axis)
                            counts['reverseCoordinates'] += 2
                            if opened is not None:
                                assert abs(opened[order][axis]-actual[order][axis])<allowance, ('open',i,order,axis)
                                counts['openCoordinates'] += 1
            # Stored actual parameter sites must sit on the requested knot side.
            authored = output['source']['fit']
            for index in authored.get('kinks',[]):
                u = authored['sites'][index]
                for side in ['left','right']:
                    knot = D(1) if index==0 and side=='left' else D(u)
                    point = rational(source,knot,side)[0]
                    for axis,key in enumerate(['x','y']):
                        expected = D(authored['points'][index][key])
                        coordinates = [D(p[key]) for p in authored['points']]
                        allowance = (max(coordinates)-min(coordinates))*D('5e-12') + D(math.ulp(float(expected)))*64
                        assert abs(point[axis]-expected)<allowance, ('kink-anchor',index,side)
            counts['curves'] += 1
        except Exception as error:
            failures.append({'id':sample['id'],'error':repr(error)})
    stable = before == fingerprints()
    print(json.dumps({'cases':len(samples),'passed':counts,'sourceStable':stable,'sourceFiles':before,'failures':failures},indent=2))
    return bool(failures) or not stable


if __name__ == '__main__':
    with localcontext() as context:
        context.prec = 100
        raise SystemExit(main())
