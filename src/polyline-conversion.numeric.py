"""Independent original-domain conversion coverage and geometric checks.

The converter certifies Bernstein coefficients. This verifier evaluates the
original NURBS using a separate Decimal Cox basis, reconstructs emitted native
bulges algebraically, and audits the entire interval-to-output correspondence.
Finite probes complement, rather than replace, the producer's interval proof.
"""
from decimal import Decimal as D, localcontext
from fractions import Fraction as F
from pathlib import Path
import hashlib
import json
import math
import os
import runpy
import subprocess

ROOT=Path(__file__).resolve().parents[1]
oracle=runpy.run_path(str(ROOT/'src/spline.numeric.py'))
rational=oracle['rational']
p=oracle['p']


def cases():
    result=[]
    def add(name,points,degree,knots,weights=None,form='open',tolerance=None,precision=20):
        sample={'points':points,'degree':degree,'options':{'knots':knots,'weights':weights or [1.]*len(points),'form':form}}
        for mode in ['line','arc']:
            result.append({'id':name+'-'+mode,'sample':sample,'options':{'mode':mode,'precision':precision,**({'tolerance':tolerance} if tolerance else {})}})
    for scale,shift in [(2.**-30,0.),(1.,0.),(1.,1024.),(2.**30,0.)]:
        add(f'quarter-{scale}-{shift}',[p(x*scale+shift,y*scale) for x,y in [(1,0),(1,1),(0,1)]],2,[0.,0.,0.,1.,1.,1.],[1.,math.sqrt(.5),1.])
    add('inflection',[p(0,0),p(3,8),p(7,-8),p(10,0)],3,[0.]*4+[1.]*4)
    add('loop',[p(0,0),p(4,6),p(-4,6),p(0,0)],3,[0.]*4+[1.]*4,form='closed')
    add('stationary-turn',[p(0,0),p(2,0),p(-1,0)],2,[0.]*3+[1.]*3)
    add('equal-full-knot',[p(0,0),p(1,0),p(1,0),p(2,1)],1,[0.,0.,.5,.5,1.,1.])
    add('disconnected-full-knot',[p(0,0),p(1,1),p(4,0),p(5,2)],1,[0.,0.,.5,.5,1.,1.])
    add('unclamped-straight',[p(0,0),p(1,0),p(4,0)],2,[-2.,-1.,0.,1.,2.,3.],[1.,2.,1.],tolerance=1e-10)
    add('periodic',[p(0,0),p(3,0),p(2,4),p(-1,2)],3,[0.,1.,2.,3.,4.],form='periodic')
    add('periodic-interior-gap',[p(0,0),p(3,0),p(2,4),p(-1,2)],1,[0.,1.,1.,2.,3.],form='periodic')
    add('closed-interior-gap',[p(0,0),p(3,0),p(2,4),p(-1,2),p(0,0)],1,[0.,0.,1.,1.,2.,3.,3.],form='closed')
    add('closed-leading-constant',[p(0,0),p(0,0),p(2,2),p(0,0)],1,[0.,0.,.25,.25,1.,1.],form='closed')
    add('periodic-leading-constant',[p(0,0),p(0,0),p(2,2),p(3,1)],1,[0.,.25,.25,.75,1.],form='periodic')
    add('weighted',[p(1,0),p(1,1),p(0,1)],2,[0.]*3+[1.]*3,[1e-6,1.,1e6])
    add('extreme-weighted',[p(1,0),p(1,1),p(0,1)],2,[0.]*3+[1.]*3,[1e-150,1e150,1e-150],tolerance=.001)
    add('degree25',[p(i/25,(i%3)/5) for i in range(26)],25,[0.]*26+[1.]*26,precision=10)
    add('degree25-nonuniform',[p(i/27,(i%3)/5) for i in range(28)],25,[0.]*26+[.3,.7]+[1.]*26,precision=10)
    add('original-wide-domain',[p(0,0),p(1,2),p(2,0)],2,[-1e100]*3+[1e100]*3)
    add('original-narrow-domain',[p(0,0),p(1,2),p(2,0)],2,[1.]*3+[math.nextafter(1.,2.)]*3)
    add('constant-middle',[p(0,0),p(1,0),p(1,0),p(1,0),p(1,0),p(2,1)],1,[0.,0.,.25,.25,.75,.75,1.,1.])
    add('precision-zero',[p(1,0),p(1,1),p(0,1)],2,[0.]*3+[1.]*3,[1.,math.sqrt(.5),1.],precision=0)
    add('precision99-exact-arc',[p(1,0),p(1,1),p(0,1)],2,[0.]*3+[1.]*3,[1.,math.sqrt(.5),1.],precision=99)
    # Line99 uses the full analytic quarter-circle check below, avoiding tens
    # of thousands of redundant Decimal basis reconstructions.
    result=[c for c in result if c['id']!='precision99-exact-arc-line']
    add('unrepresentable-endpoint',[p(0,0),p(1,0),p(4,0)],2,[-2.,-1.,0.,1.,2.,3.],[1.,2.,1.],tolerance=1e-20)
    for c in result:
        if c['id'].startswith('unrepresentable-endpoint'):c['expectedRefusal']=True
    add('isolated-constant',[p(100,100),p(100,100),p(0,0),p(1,0)],1,[0.,0.,.5,.5,1.,1.],tolerance=.001)
    for c in result:
        if c['id'].startswith('isolated-constant'):c['isolatedRefusal']=True
    return result


JS=r'''
import {readFileSync} from 'node:fs';
import {createControlSpline} from './src/spline.ts';
import {planPolylineConversion} from './src/polyline-conversion.ts';
const cases=JSON.parse(readFileSync(0,'utf8'));
console.log(JSON.stringify(cases.map(c=>{
 try { const source=createControlSpline(c.sample.points,c.sample.degree,c.sample.options);const before=JSON.stringify(source);
 return {plan:planPolylineConversion(source,c.options),unchanged:JSON.stringify(source)===before};
 }catch(error){return {error:String(error)}}
}),(_,value)=>typeof value==='bigint'?value.toString():value));
'''


def native_point(a,b,bulge,t):
    a=[D(a[k]) for k in ['x','y']];b=[D(b[k]) for k in ['x','y']]
    if not bulge:return tuple((1-t)*x+t*y for x,y in zip(a,b))
    h=D(bulge);w=(1-h*h)/(1+h*h)
    middle=[(a[0]+b[0])/2+h*(b[1]-a[1])/2,(a[1]+b[1])/2-h*(b[0]-a[0])/2]
    weighted=[(1+w)*middle[i]-(a[i]+b[i])/2 for i in range(2)]
    denominator=(1-t)**2+2*w*t*(1-t)+t*t
    return tuple(((1-t)**2*a[i]+2*t*(1-t)*weighted[i]+t*t*b[i])/denominator for i in range(2))


def line_distance(q,a,b):
    a=tuple(D(a[k]) for k in ['x','y']);b=tuple(D(b[k]) for k in ['x','y'])
    v=[y-x for x,y in zip(a,b)];length=sum(x*x for x in v)
    t=max(D(0),min(D(1),sum((x-y)*z for x,y,z in zip(q,a,v))/length))
    return sum((x-y-t*z)**2 for x,y,z in zip(q,a,v)).sqrt()


def expected_spans(sample):
    knots=sample['options']['knots'];periodic=sample['options']['form']=='periodic'
    lo,hi=(knots[0],knots[-1]) if periodic else (knots[sample['degree']],knots[len(sample['points'])])
    sites=sorted(set([lo,hi,*[k for k in knots if lo<k<hi]]))
    return list(zip(sites,sites[1:]))


def fingerprints():
    return {name:hashlib.sha256((ROOT/name).read_bytes()).hexdigest() for name in
            ['src/polyline-conversion.ts','src/spline.ts','src/polyline.ts','src/analytic.ts']}


def precision99_line():
    case={'sample':{'points':[p(1,0),p(1,1),p(0,1)],'degree':2,
          'options':{'knots':[0.]*3+[1.]*3,'weights':[1.,math.sqrt(.5),1.],'form':'open'}},
          'options':{'mode':'line','precision':99}}
    process=subprocess.run([os.environ.get('CAD_NODE','node'),'--experimental-strip-types','--input-type=module','--eval',JS],
                           input=json.dumps([case]),text=True,capture_output=True,cwd=ROOT,check=True)
    result=json.loads(process.stdout)[0];assert 'error' not in result,result
    plan=result['plan'];assert len(plan['polylines'])==1 and not plan['polylines'][0]['closed']
    vertices=plan['polylines'][0]['vertices'];assert all(v['bulge']==0 for v in vertices)
    points=[(v['point']['x'],v['point']['y']) for v in vertices]
    angles=[math.atan2(y,x) for x,y in points]
    assert angles[0]==0 and angles[-1]==math.pi/2
    assert all(a<b for a,b in zip(angles,angles[1:]))
    radial=max(abs(math.hypot(x,y)-1) for x,y in points)
    sagitta=max(2*math.sin((b-a)/4)**2 for a,b in zip(angles,angles[1:]))
    tolerance=float(D(plan['toleranceUnits'])*D(2)**-1074)
    # |w-sqrt(.5)| <= |w²-.5|/w. For this rational quadratic both
    # denominators exceed .7 and the numerator sensitivity is <= .25,
    # so the positional perturbation is smaller than the weight error.
    w=F(math.sqrt(.5));assert w>F(7,10)
    source_error=math.nextafter(float(abs(w*w-F(1,2))/w),math.inf)
    error=sagitta+radial+source_error
    assert error<tolerance,(error,tolerance)
    return {'segments':len(vertices)-1,'effectiveTolerance':tolerance,'analyticErrorBound':error}


def main():
    before=fingerprints();samples=cases()
    process=subprocess.run([os.environ.get('CAD_NODE','node'),'--experimental-strip-types','--input-type=module','--eval',JS],
                           input=json.dumps(samples),text=True,capture_output=True,cwd=ROOT,check=True)
    results=json.loads(process.stdout);failures=[];counts={'curves':0,'precisionRefusals':0,'isolatedPointRefusals':0,'intervals':0,'arcSegments':0,'lineSegments':0,'vertexIntervals':0,'geometricProbes':0}
    for case,result in zip(samples,results,strict=True):
        try:
            if case.get('isolatedRefusal'):
                assert 'constant' in result.get('error','').lower(),result
                counts['isolatedPointRefusals']+=1
                continue
            if case.get('expectedRefusal'):
                # Exact active endpoint is 2/3; its nearest binary64 coordinate
                # lies farther away than this requested engineering tolerance.
                assert abs(F(float(F(2,3)))-F(2,3))>F(case['options']['tolerance'])
                assert 'coordinate precision' in result.get('error',''),result
                counts['precisionRefusals']+=1
                continue
            assert 'error' not in result,result
            assert result['unchanged']
            plan=result['plan'];sample=case['sample'];tolerance=D(plan['toleranceUnits'])*D(2)**-1074
            paths=plan['polylines'];seen=set();partitions={span:[] for span in expected_spans(sample)}
            if 'interior-gap' in case['id']:
                assert len(paths)==1 and not paths[0]['closed'],'Continuous seam split into separate components'
            if 'disconnected-full-knot' in case['id']:
                assert len(paths)==2 and all(not path['closed'] for path in paths),'Disconnected source was bridged'
            for interval in plan['intervals']:
                span=tuple(interval['span']);assert span in partitions,span
                part=int(interval['part']);depth=interval['depth'];start=F(part,2**depth);end=F(part+1,2**depth)
                assert 0<=start<end<=1
                partitions[span].append((start,end));counts['intervals']+=1
                a,b=map(D,span);low=a+(b-a)*D(start.numerator)/D(start.denominator);high=a+(b-a)*D(end.numerator)/D(end.denominator)
                key=(interval.get('pathIndex'),interval.get('segmentIndex'))
                if interval['kind']=='vertex':
                    vertex=paths[interval['pathIndex']]['vertices'][interval['vertexIndex']]['point']
                    for step in range(9):
                        t=D(step)/8;u=low+(high-low)*t
                        actual=rational(sample,u,'left' if step==8 else 'right')[0]
                        error=sum((actual[i]-D(vertex[axis]))**2 for i,axis in enumerate(['x','y'])).sqrt()
                        assert error<=tolerance,('vertex-radius',str(error),str(tolerance))
                        counts['geometricProbes']+=1
                    counts['vertexIntervals']+=1
                    continue
                if interval['kind']=='constant':
                    # A stationary interval still has geometric coverage: its
                    # point must be represented by the declared output vertex.
                    values=[rational(sample,low+(high-low)*D(i)/4,'left' if i==4 else 'right') for i in range(5)]
                    vertex=paths[interval['pathIndex']]['vertices'][interval['vertexIndex']]['point']
                    assert sum((values[0][0][i]-D(vertex[axis]))**2 for i,axis in enumerate(['x','y'])).sqrt()<=tolerance
                    for value in values:
                        assert all(abs(x-y)<D('1e-60') for x,y in zip(value[0],values[0][0]))
                        assert all(abs(x)<D('1e-60') for order in value[1:] for x in order)
                    continue
                assert key not in seen,key;seen.add(key)
                path=paths[key[0]];vertices=path['vertices'];index=key[1]
                assert 0<=index<len(vertices)-(0 if path['closed'] else 1)
                first=vertices[index];last=vertices[(index+1)%len(vertices)];bulge=first['bulge']
                counts['arcSegments' if bulge else 'lineSegments']+=1
                for step in range(9):
                    t=D(step)/8;u=low+(high-low)*t
                    actual=rational(sample,u,'left' if step==8 else 'right')[0]
                    output=native_point(first['point'],last['point'],bulge,t)
                    error=(sum((x-y)**2 for x,y in zip(actual,output)).sqrt() if bulge or step in [0,8]
                           else line_distance(actual,first['point'],last['point']))
                    # Decimal arithmetic uses original binary64 inputs and exact
                    # dyadic interval addresses, including unrepresentable u.
                    assert error<=tolerance*(1+D('1e-40')),('error',key,step,str(error),str(tolerance))
                    counts['geometricProbes']+=1
            for span,parts in partitions.items():
                parts.sort();assert parts and parts[0][0]==0 and parts[-1][1]==1,(span,parts)
                assert all(x[1]==y[0] for x,y in zip(parts,parts[1:])),('coverage-gap-or-overlap',span)
            expected={(i,j) for i,path in enumerate(paths) for j in range(len(path['vertices'])-(0 if path['closed'] else 1))}
            assert seen==expected,('output-correspondence',seen^expected)
            counts['curves']+=1
        except Exception as error:failures.append({'id':case['id'],'error':repr(error)})
    high_precision=precision99_line()
    stable=before==fingerprints()
    print(json.dumps({'cases':len(samples),'passed':counts,'precision99Line':high_precision,'sourceStable':stable,'sourceFiles':before,'failures':failures},indent=2))
    return bool(failures) or not stable


if __name__=='__main__':
    with localcontext() as context:
        context.prec=180
        raise SystemExit(main())
