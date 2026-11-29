"""Independent Decimal locus/jet checks for exact native NURBS edits.

Both the original and returned control definitions are evaluated by the Cox
basis oracle, independently of the application's evaluator and edit algorithm.
CAD_NUMERIC_OPERATIONS may select a subset while implementation is in progress.
"""
from collections import Counter
from decimal import Decimal as D, localcontext
from pathlib import Path
import hashlib
import json
import math
import os
import runpy
import subprocess

ROOT = Path(__file__).resolve().parents[1]
oracle = runpy.run_path(str(ROOT / 'src/spline.numeric.py'))
rational = oracle['rational']
p = oracle['p']


def samples():
    result = oracle['cases']()
    def add(name, points, degree, knots, weights, form='open'):
        result.append({'id': name, 'points': points, 'degree': degree,
                       'options': {'knots': knots, 'weights': weights, 'form': form}})
    add('unclamped_nonuniform', [p(0,0),p(2,3),p(4,-2),p(6,1),p(8,0)],
        2, [-3.,-2.,-1.,0.,.5,1.,2.,3.], [1.,2.,.5,3.,1.])
    add('closed_nonperiodic', [p(0,0),p(2,0),p(2,2),p(0,0)],
        2, [0.,0.,0.,.5,1.,1.,1.], [1.,2.,.5,1.], 'closed')
    add('discontinuous_spans', [p(0,0),p(1,2),p(2,0),p(4,3),p(5,0),p(6,2)],
        2, [0.,0.,0.,.5,.5,.5,1.,1.,1.], [1.,2.,1.,3.,1.,2.])
    add('periodic_repeated_seam', [p(0,0),p(3,0),p(2,4),p(-1,2)],
        3, [0.,0.,1.,2.,3.], [1.,2.,1.,.5], 'periodic')
    add('translated_representable', [p(1024+x,y) for x,y in [(0,0),(2,1),(8,1),(10,0)]],
        3, [0.,0.,0.,0.,1.,1.,1.,1.], [1.,1.,1.,1.])
    for weights in [[1e-12,1.,1e12],[1e-150,1e150,1e-150]]:
        add(f'nonuniform_weight_range_{len(result)}', [p(1,0),p(1,1),p(0,1)],
            2,[0.,0.,0.,1.,1.,1.],weights)
    return result


def domain(sample):
    knots = sample['options']['knots']
    return ((knots[0],knots[-1]) if sample['options']['form']=='periodic'
            else (knots[sample['degree']],knots[len(sample['points'])]))


def definition(spline):
    return {'points': spline['controlPoints'], 'degree': spline['degree'],
            'options': {key: spline[key] for key in ['knots','weights','form']}}


def precision_boundaries():
    # Independently establish why these two canonical refinements can refuse;
    # their companion, less-conditioned controls still must be admitted.
    assert D(float(D(1e16)+D('.75'))) != D(1e16)+D('.75')
    assert D(float(D(1024)+D('.75'))) == D(1024)+D('.75')
    points=[p(1,0),p(1,1),p(0,1)]
    weights=[1e-150,1e150,1e-150]
    source={'points':points,'degree':2,'options':{'form':'open','weights':weights,'knots':[0.,0.,0.,1.,1.,1.]}}
    t=D('.375')
    derived=[points[0]]
    masses=[weights[0]]
    for i in [1,2]:
        mass=(1-t)*D(weights[i-1])+t*D(weights[i])
        masses.append(float(mass))
        derived.append({axis:float(((1-t)*D(weights[i-1])*D(points[i-1][axis])+
                                    t*D(weights[i])*D(points[i][axis]))/mass) for axis in ['x','y']})
    target={'points':derived+[points[-1]],'degree':2,
            'options':{'form':'open','weights':masses+[weights[-1]],'knots':[0.,0.,0.,.375,1.,1.,1.]}}
    assert abs(rational(source,D(0))[2][0]+2)<D('1e-100')
    assert rational(target,D(0))[2][0]==0
    return 2


JS = r'''
import {readFileSync} from 'node:fs';
import {createControlSpline} from './src/spline.ts';
import {planSplineEdit} from './src/spline-edit.ts';
const cases=JSON.parse(readFileSync(0,'utf8'));
console.log(JSON.stringify(cases.map(({sample,operation})=>{
 const source=createControlSpline(sample.points,sample.degree,sample.options);
 const before=JSON.stringify(source);
 try {
  const result=planSplineEdit(source,operation);
  const twice=operation.kind==='reverse'?planSplineEdit(result.spline,operation).spline:undefined;
  return {result:result.spline,twice,inputUnchanged:JSON.stringify(source)===before};
 }catch(error){return {error:String(error),inputUnchanged:JSON.stringify(source)===before};}
})));
'''


def fingerprints():
    paths=['src/spline.ts','src/spline-edit.ts','src/spline-fit.ts','src/analytic.ts']
    return {name:hashlib.sha256((ROOT/name).read_bytes()).hexdigest() for name in paths}


def compare(source, edited, reverse, counts):
    low,high=map(D,domain(source))
    assert tuple(map(D,domain(edited)))==(low,high), 'original parameter domain changed'
    assert edited['options']['form']==source['options']['form'], 'form changed'
    sites={low,high}
    sites.update(low+(high-low)*D(i)/16 for i in range(1,16))
    # Query both sides of every original knot. Reflect the sample locations for
    # reversal, rather than assuming a symmetric knot vector.
    sites.update(low+high-D(k) if reverse else D(k)
                 for k in source['options']['knots'] if low<D(k)<high)
    for u in sorted(sites):
        for side in (['right'] if u==low else ['left'] if u==high else ['left','right']):
            old_u=(high if u==low else low if u==high else low+high-u) if reverse else u
            old_side=('left' if side=='right' else 'right') if reverse else side
            expected=rational(source,old_u,old_side)
            actual=rational(edited,u,side)
            active=sorted({low,high,*[D(k) for k in source['options']['knots'] if low<D(k)<high]})
            interval=next(b-a for a,b in zip(active,active[1:])
                          if (a<=old_u<b if old_side=='right' else a<old_u<=b))
            for order in range(3):
                for axis in range(2):
                    value=expected[order][axis]*(-1 if reverse and order==1 else 1)
                    coords=[D(point['xy'[axis]]) for point in source['points']]
                    variation=max(coords)-min(coords)
                    # Keep world translation from disguising local shape error.
                    control_cell=max(D(math.ulp(float(v))) for v in coords)
                    # Editing rounds new control coefficients. Derivative
                    # conditioning depends on the active local span length,
                    # not the complete domain. Compare normalized local jets.
                    allowance=(variation*D('3e-11')+control_cell*4)/interval**order
                    rounded=float(value)
                    allowance+=(D(math.ulp(rounded))*128 if math.isfinite(rounded)
                                else abs(value)*D('3e-14'))
                    assert abs(actual[order][axis]-value)<=allowance, (
                        'locus/jet',str(u),side,order,axis,str(actual[order][axis]),str(value),str(allowance))
                    counts['coordinates' if order==0 else 'derivativeCoordinates']+=1


if __name__=='__main__':
    with localcontext() as context:
        # The most extreme weight-ratio controls need over 600 digits to
        # distinguish cancellation in second rational derivatives.
        context.prec=750
        boundary_proofs=precision_boundaries()
        selected=set(os.environ.get('CAD_NUMERIC_OPERATIONS','insert-knot,elevate,reverse,purge-fit').split(','))
        jobs=[]
        for sample in samples():
            low,high=map(D,domain(sample))
            operations=[{'kind':'reverse'},{'kind':'purge-fit'},
                        {'kind':'insert-knot','parameter':float(low+(high-low)*D('0.375'))}]
            if sample['degree']<25:
                operations.extend({'kind':'elevate','degree':degree}
                                  for degree in sorted({sample['degree']+1,25}))
            jobs.extend({'sample':sample,'operation':op} for op in operations if op['kind'] in selected)
        before=fingerprints()
        run=subprocess.run([os.environ.get('CAD_NODE','node'),'--experimental-strip-types','--input-type=module','--eval',JS],
                           cwd=ROOT,input=json.dumps(jobs),text=True,capture_output=True,check=True)
        outputs=json.loads(run.stdout)
        failures=[]
        counts={'edits':0,'coordinates':0,'derivativeCoordinates':0,'doubleReversals':0,'precisionRefusals':0}
        for job,output in zip(jobs,outputs,strict=True):
            sample,op=job['sample'],job['operation']
            try:
                assert output['inputUnchanged'], 'source mutated'
                precision_boundary=(sample['id']=='translated_derivatives' or
                                    sample['options']['weights']==[1e-150,1e150,1e-150])
                if 'error' in output and precision_boundary and op['kind'] in ['insert-knot','elevate']:
                    # Canonical refined/elevated X controls need fractions
                    # below the 2-unit cell at 1e16 (e.g. insertion yields
                    # x0+0.75). Paired translated_representable must succeed.
                    # At weight ratio1e300, canonical controls round to equal
                    # coordinates and erase a nonzero source endpoint jet.
                    # A future faithful representation is also accepted.
                    assert 'precision' in output.get('error','').lower(),output
                    counts['precisionRefusals']+=1
                    continue
                assert 'error' not in output,output.get('error')
                edited=definition(output['result'])
                if op['kind']=='elevate':
                    assert edited['degree']==op['degree']
                    increment=op['degree']-sample['degree']
                    low,high=domain(sample)
                    old=Counter(k for k in sample['options']['knots'] if low<k<high)
                    new=Counter(k for k in edited['options']['knots'] if low<k<high)
                    assert new==Counter({k:n+increment for k,n in old.items()}),('interior continuity',old,new)
                elif op['kind']=='insert-knot':
                    assert edited['degree']==sample['degree']
                    assert Counter(edited['options']['knots'])==Counter(sample['options']['knots'])+Counter([op['parameter']])
                compare(sample,edited,op['kind']=='reverse',counts)
                if output.get('twice'):
                    compare(sample,definition(output['twice']),False,counts)
                    counts['doubleReversals']+=1
                counts['edits']+=1
            except Exception as error:
                failures.append({'case':sample['id'],'operation':op,'error':repr(error)})
        after=fingerprints()
        if before!=after:failures.append({'case':'source-stability','error':'Source changed during run; not a final gate.'})
        print(json.dumps({'method':__doc__,'cases':len(jobs),'selectedOperations':sorted(selected),'passed':counts,
                          'independentlyEstablishedPrecisionBoundaries':boundary_proofs,
                          'failures':failures,'sourceStable':before==after,'sourceFiles':before},indent=2))
        raise SystemExit(bool(failures))
