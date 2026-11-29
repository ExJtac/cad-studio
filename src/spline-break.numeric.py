"""Independent rational-polynomial/Sturm nearest projection and retained spline checks.

Builds span polynomials directly from the Cox definition over exact binary64
Fractions. Root isolation uses power-basis Sturm division, independently of
the production Bernstein geometry and sign-variation search.
"""
from decimal import Decimal as D, localcontext
from fractions import Fraction as F
from functools import lru_cache
from pathlib import Path
import hashlib
import json
import math
import os
import runpy
import subprocess

ROOT = Path(__file__).resolve().parents[1]
base = runpy.run_path(str(ROOT/'src/spline.numeric.py'))
rational, p = base['rational'], base['p']


def trim(a):
    a = list(a)
    while len(a)>1 and not a[-1]: a.pop()
    return a


def add(a,b):
    return trim([(a[i] if i<len(a) else F(0))+(b[i] if i<len(b) else F(0)) for i in range(max(len(a),len(b)))])


def scale(a,k): return trim([v*k for v in a])
def sub(a,b): return add(a,scale(b,-1))
def derivative(a): return trim([i*a[i] for i in range(1,len(a))] or [F(0)])


def multiply(a,b):
    out=[F(0)]*(len(a)+len(b)-1)
    for i,x in enumerate(a):
        for j,y in enumerate(b): out[i+j]+=x*y
    return trim(out)


def value(a,x):
    out=F(0)
    for v in reversed(a): out=out*x+v
    return out


def divide(a,b):
    a=trim(a);q=[F(0)]*max(1,len(a)-len(b)+1)
    while a!=[0] and len(a)>=len(b):
        k=len(a)-len(b);m=a[-1]/b[-1];q[k]=m
        a=sub(a,[F(0)]*k+scale(b,m))
    return trim(q),a


def roots(poly):
    poly=list(map(F,poly))
    if poly==[0]: return None
    a,b=poly,derivative(poly)
    while b!=[0]: a,b=b,divide(a,b)[1]
    poly=divide(poly,a)[0]
    if len(poly)==1: return []
    endpoints=[]
    for x in [F(0),F(1)]:
        if value(poly,x)==0:
            endpoints.append(x);poly=divide(poly,[-x,F(1)])[0]
    if len(poly)==1: return endpoints
    chain=[poly,derivative(poly)]
    while chain[-1]!=[0]:
        rest=scale(divide(chain[-2],chain[-1])[1],-1)
        if rest==[0]: break
        # Positive normalization preserves Sturm signs and keeps integer sizes modest.
        chain.append(scale(rest,1/abs(rest[-1])))
    def variations(x):
        signs=[1 if y>0 else -1 for f in chain if (y:=value(f,x))]
        return sum(a!=b for a,b in zip(signs,signs[1:]))
    queue=[(F(0),F(1),variations(F(0)),variations(F(1)))];out=endpoints
    while queue:
        lo,hi,vl,vh=queue.pop()
        if vl==vh: continue
        if hi-lo<F(1,2**100) and vl-vh==1:
            out.append((lo+hi)/2);continue
        mid=(lo+hi)/2;vm=variations(mid)
        queue.extend([(lo,mid,vl,vm),(mid,hi,vm,vh)])
    return sorted(out)


def domain(s):
    k=s['options']['knots']
    return (F(k[0]),F(k[-1])) if s['options']['form']=='periodic' else (F(k[s['degree']]),F(k[len(s['points'])]))


def spans(sample):
    degree=sample['degree'];points=sample['points'];weights=list(map(F,sample['options']['weights']));knots=list(map(F,sample['options']['knots']))
    if sample['options']['form']=='periodic':
        count=len(points);cycle=knots[-1]-knots[0]
        knots=[knots[i%count]+(i//count)*cycle for i in range(-degree,count+degree+1)]
        points=[points[i%count] for i in range(count+degree)];weights=[weights[i%count] for i in range(count+degree)]
    for index in range(degree,len(points)):
        lo,hi=knots[index:index+2]
        if lo==hi: continue
        @lru_cache(None)
        def basis(i,level):
            if not level:return [F(i==index)]
            first=knots[i+level]-knots[i];last=knots[i+level+1]-knots[i+1]
            return add(multiply([(lo-knots[i])/first,(hi-lo)/first],basis(i,level-1)) if first else [F(0)],
                       multiply([(knots[i+level+1]-lo)/last,-(hi-lo)/last],basis(i+1,level-1)) if last else [F(0)])
        w=[F(0)];axes=[[F(0)],[F(0)]]
        for i,point in enumerate(points):
            mass=scale(basis(i,degree),weights[i]);w=add(w,mass)
            for axis,key in enumerate(['x','y']):axes[axis]=add(axes[axis],scale(mass,F(point[key])))
        yield lo,hi,axes,w


def nearest(sample,pick):
    candidates=[];root_count=0
    for lo,hi,axes,w in spans(sample):
        stationary=[F(0)]
        for a,key in zip(axes,['x','y']):
            stationary=add(stationary,multiply(sub(a,scale(w,F(pick[key]))),sub(multiply(derivative(a),w),multiply(a,derivative(w)))))
        found=roots(stationary)
        if found is None:
            # Constant-distance spans carry multiple station witnesses.
            found=[F(1,4),F(3,4)]
        root_count+=len(found)
        for t in set([F(0),F(1),*found]):
            point=tuple(value(a,t)/value(w,t) for a in axes)
            distance=sum((x-F(pick[k]))**2 for x,k in zip(point,['x','y']))
            u=lo+(hi-lo)*t
            start,end=domain(sample)
            if sample['options']['form']!='open' and u==end:u=start
            candidates.append((distance,u,point,'left' if t==1 else 'right'))
    candidates.sort(key=lambda c:c[0]);best=candidates[0]
    extent=max(F(1,2**1000),max(F(q[k]) for q in sample['points'] for k in ['x','y'])-min(F(q[k]) for q in sample['points'] for k in ['x','y']))
    tied=[c for c in candidates if abs(c[0]-best[0])<extent**2/F(10**24)]
    ambiguous=any(abs(c[1]-best[1])>(domain(sample)[1]-domain(sample)[0])/F(10**24) or c[2]!=best[2] and abs(c[1]-best[1])==0 for c in tied)
    return {'parameter':best[1],'point':best[2],'side':best[3],'ambiguous':ambiguous,'roots':root_count}


def cases():
    out=[]
    def addcase(name,points,degree,knots,first,second=None,weights=None,form='open'):
        out.append({'id':name,'points':points,'degree':degree,'options':{'knots':knots,'weights':weights or [1.]*len(points),'form':form},'first':first,**({'second':second} if second else {})})
    for size in [2.**-30,1.,2.**30]:
        for translated in [False,True]:
            def pt(x,y):return p((x+(3 if translated else 0))*size,(y+(7 if translated else 0))*size)
            addcase(f'parabola-{size}-{translated}',[pt(0,0),pt(1,0),pt(2,2)],2,[0.,0.,0.,1.,1.,1.],pt(.9,.6))
            addcase(f'quarter-{size}-{translated}',[pt(1,0),pt(1,1),pt(0,1)],2,[0.,0.,0.,1.,1.,1.],pt(1.5,.5),pt(.5,1.5),[1.,math.sqrt(.5),1.])
    for reverse in [False,True]:
        a,b=p(1,4),p(4,-2)
        addcase(f'weighted-cubic-{reverse}',[p(0,0),p(0,5),p(5,-4),p(6,1)],3,[0.]*4+[1.]*4,b if reverse else a,a if reverse else b,[1.,2.,.5,1.])
    for first in [p(-2,1),p(12,1),p(4,1)]:
        addcase(f'line25-{first}',[p(i,0) for i in range(26)],25,[0.]*26+[1.]*26,first)
    addcase('nonuniform',[p(0,0),p(1,3),p(2,-1),p(4,2),p(5,0)],2,[0.,0.,0.,.25,.75,1.,1.,1.],p(1,1),p(4,1),[1.,2.,1.,.5,1.])
    addcase('unclamped',[p(0,0),p(1,3),p(2,-1),p(4,2),p(5,0)],2,[-2.,-1.,0.,1.,2.,3.,4.,5.],p(1,1),p(4,1),[1.,2.,1.,.5,1.])
    addcase('disconnected-sided',[p(0,0),p(1,0),p(10,0),p(11,0)],1,[0.,0.,1.,1.,2.,2.],p(1,1))
    addcase('distant-decoy',[p(0,0),p(2,0),p(0,5),p(2,5)],1,[0.,0.,1.,1.,2.,2.],p(1,4.9))
    addcase('equal-distance',[p(0,0),p(2,0),p(0,2),p(2,2)],1,[0.,0.,1.,1.,2.,2.],p(1,1))
    addcase('stationary-flat-unique',[p(-1,0),p(2,0),p(-4,0),p(8,0)],3,[0.]*4+[1.]*4,p(0,1))
    addcase('repeated-root-and-endpoint-tie',[p(-3,0),p(4,0),p(-4,0),p(0,0)],3,[0.]*4+[1.]*4,p(0,1))
    for a,b in [(p(1,-1),p(3,1)),(p(3,1),p(1,-1))]:
        addcase(f'periodic-square-{a}',[p(0,0),p(2,0),p(2,2),p(0,2)],1,[0.,1.,2.,3.,4.],a,b,form='periodic')
        addcase(f'closed-cubic-{a}',[p(0,0),p(4,0),p(4,4),p(0,0)],3,[0.]*4+[1.]*4,a,b,[1.,2.,.5,3.],'closed')
    addcase('wrapped-domain-affine-recovery',[p(0,0),p(2,0),p(2,2),p(0,2)],1,[-1.7e308,-8.5e307,0.,8.5e307,1.7e308],p(1,-1),p(3,1),form='periodic')
    out[-1]['mappingOnly']=True
    for name,a,b in [('station-alias-refusal',7000000000000009.,7000000000000010.),('distinct-station-control',7000000000000008.,7000000000000012.)]:
        addcase(name,[p(0,0),p(1e16,0)],1,[0.,0.,1.,1.],p(a,1),p(b,1))
        out[-1]['sourceStationAlias']=name=='station-alias-refusal'
        out[-1]['distinctStationControl']=name=='distinct-station-control'
    addcase('translated-station-alias',[p(-7e15,0),p(3e15,0)],1,[0.,0.,1.,1.],p(0,1),p(.001,1))
    out[-1]['sourceStationAlias']=True
    addcase('translated-projection-refusal',[p(-7e15,0),p(3e15,0)],1,[0.,0.,1.,1.],p(0,1))
    out[-1]['representationRefusal']=True
    addcase('translated-exact-control',[p(-7e15,0),p(3e15,0)],1,[0.,0.,1.,1.],p(-2e15,1))
    return out


JS=r'''
import {readFileSync} from 'node:fs';import {createControlSpline} from './src/spline.ts';import {History} from './src/cad.ts';import {breakSplineGeometry} from './src/break.ts';
console.log(JSON.stringify(JSON.parse(readFileSync(0,'utf8')).map(s=>{
 const source=createControlSpline(s.points,s.degree,s.options),history=new History();history.execute({type:'add',entity:{...source,id:'source',layerId:'0'}});const before=history.document;let allocated=0;
 try{if(s.mappingOnly){const result=breakSplineGeometry(source,s.first,s.second);return {result,pieces:result.pieces,mappings:result.intervals}}
 const result=history.breakEntity('source',s.first,s.second,()=>`new-${++allocated}`);const pieces=history.document.entities;if(result.changed){history.undo();if(JSON.stringify(history.document)!==JSON.stringify(before))throw Error('Undo mismatch');history.redo();}return {result,pieces,allocated}}
 catch(error){return {error:String(error),unchanged:history.document===before,allocated}}
})));
'''


def definition(s):return {'points':s['controlPoints'],'degree':s['degree'],'options':{k:s[k] for k in ['form','knots','weights']}}
def dec(f):return D(f.numerator)/D(f.denominator)


def main():
    assert len(roots([F(1,16),F(-1,2),1]))==1  # A repeated root is one station.
    assert len(roots([1,0,1]))==0
    assert roots([0,-1,1])==[F(0),F(1)]
    names=['src/spline.ts','src/break.ts','src/cad.ts','src/bernstein.ts',*['src/'+p.name for p in (ROOT/'src').glob('spline-*projection*.ts')],*['src/'+p.name for p in (ROOT/'src').glob('spline-break.ts')]]
    hashes=lambda:{n:hashlib.sha256((ROOT/n).read_bytes()).hexdigest() for n in names}
    before=hashes();inputs=cases();run=subprocess.run([os.environ.get('CAD_NODE','node'),'--experimental-strip-types','--input-type=module','--eval',JS],cwd=ROOT,input=json.dumps(inputs),text=True,capture_output=True,check=True)
    outputs=json.loads(run.stdout);failures=[];counts={'cases':0,'projectionCoordinates':0,'sliceCoordinates':0,'sliceDerivatives':0,'stationaryRoots':0,'ambiguities':0,'precisionRefusals':0}
    for sample,output in zip(inputs,outputs,strict=True):
        try:
            picks=[sample['first']]+([sample['second']] if 'second' in sample else [])
            expected=[nearest(sample,pick) for pick in picks];counts['stationaryRoots']+=sum(x['roots'] for x in expected)
            if sample.get('sourceStationAlias'):
                # Establish the native parameter representation boundary independently.
                start=F(sample['points'][0]['x']);length=F(sample['points'][-1]['x'])-start
                a,b=[(F(pick['x'])-start)/length for pick in picks]
                assert a!=b and float(a)==float(b) and picks[0]['x']!=picks[1]['x']
                assert 'error' in output and any(word in output['error'].lower() for word in ['precision','distinguish','station']),output
                assert output['unchanged'] and output['allocated']==0
                counts['precisionRefusals']+=1;counts['cases']+=1;continue
            if sample.get('representationRefusal'):
                start=F(sample['points'][0]['x']);length=F(sample['points'][-1]['x'])-start
                parameter=(F(picks[0]['x'])-start)/length
                assert abs(start+F(float(parameter))*length-F(picks[0]['x']))>F(1,10)
                assert 'error' in output and any(word in output['error'].lower() for word in ['precision','distinguish','station']),output
                assert output['unchanged'] and output['allocated']==0
                counts['precisionRefusals']+=1;counts['cases']+=1;continue
            if any(x['ambiguous'] for x in expected):
                assert 'error' in output and any(word in output['error'].lower() for word in ['ambiguous','equally near']),output
                assert output['unchanged'] and output['allocated']==0;counts['ambiguities']+=1;counts['cases']+=1;continue
            assert 'error' not in output,output
            if sample.get('distinctStationControl'):
                assert len(output['pieces'])==2
                left=output['pieces'][0]['controlPoints'][-1]['x'];right=output['pieces'][1]['controlPoints'][0]['x']
                assert left<right
                assert abs(left-picks[0]['x'])<=2*math.ulp(left) and abs(right-picks[1]['x'])<=2*math.ulp(right)
            extent=max(abs(F(q[k])) for q in sample['points'] for k in ['x','y']) or F(1)
            for e,point in zip(expected,output['result']['projectedPoints'],strict=True):
                for axis,key in enumerate(['x','y']):
                    assert abs(F(point[key])-e['point'][axis])<=extent/F(10**10)+F(math.ulp(point[key]))*128,('projection',e,point)
                    counts['projectionCoordinates']+=1
            start,end=domain(sample);a=expected[0]['parameter'];b=expected[-1]['parameter'];period=end-start
            if sample.get('mappingOnly'):
                assert len(output['pieces'])==1
                actual=definition(output['pieces'][0]);mappings=output['mappings'][0]
                sources=[(b,end),(start,a)]
                assert len(mappings)==len(sources)
                assert mappings[0]['output'][1]==mappings[1]['output'][0]
                assert domain(actual)==(F(mappings[0]['output'][0]),F(mappings[-1]['output'][1]))
                for mapping,(want_low,want_high) in zip(mappings,sources,strict=True):
                    source_low,source_high=map(F,mapping['source']);low,high=map(F,mapping['output'])
                    assert low<high and source_low<source_high
                    assert abs(source_low-want_low)<=period/F(10**12) and abs(source_high-want_high)<=period/F(10**12)
                    rate=(source_high-source_low)/(high-low)
                    for i in range(13):
                        u=low+(high-low)*F(i,12);original=source_low+(u-low)*rate;side='left' if i==12 else 'right'
                        want=rational(sample,dec(original),side);got=rational(actual,dec(u),side)
                        for order in range(3):
                            for axis in range(2):
                                transformed=want[order][axis]*dec(rate)**order
                                allowance=dec(extent)*D('1e-9')/dec(high-low)**order+D(math.ulp(float(transformed)))*128
                                assert abs(got[order][axis]-transformed)<=allowance,('mapped-slice',i,order,axis)
                                counts['sliceCoordinates' if order==0 else 'sliceDerivatives']+=1
                counts['cases']+=1;continue
            if sample['options']['form']=='open':
                lo,hi=sorted([a,b]);intervals=[(start,lo),(hi,end)];intervals=[v for v in intervals if v[1]>v[0]]
            else:intervals=[(b,a if a>b else a+period)]
            pieces=output['pieces'];assert len(pieces)==len(intervals),(len(pieces),intervals)
            for item,(lo,hi) in zip(pieces,intervals,strict=True):
                actual=definition(item);low,high=domain(actual)
                assert actual['degree']==sample['degree']
                assert abs(low-lo)<=period/F(10**10) and abs(high-hi)<=period/F(10**10),('domain',domain(actual),(lo,hi))
                sites={low,high,*[low+(high-low)*F(i,12) for i in range(1,12)]}
                sites.update(F(k) for k in actual['options']['knots'] if low<F(k)<high)
                for u in sites:
                    for side in (['right'] if u==low else ['left'] if u==high else ['left','right']):
                        original=u-period if u>end or u==end and side=='right' and high>end else u
                        want=rational(sample,dec(original),side);got=rational(actual,dec(u),side)
                        for order in range(3):
                            for axis in range(2):
                                allowance=dec(extent)*D('1e-9')/dec(period)**order+D(math.ulp(float(want[order][axis])))*128
                                assert abs(got[order][axis]-want[order][axis])<=allowance,('slice',str(u),side,order,axis)
                                counts['sliceCoordinates' if order==0 else 'sliceDerivatives']+=1
            counts['cases']+=1
        except Exception as error:failures.append({'id':sample['id'],'error':repr(error)})
    stable=before==hashes();print(json.dumps({'cases':len(inputs),'passed':counts,'sourceStable':stable,'sourceFiles':before,'failures':failures},indent=2));return bool(failures) or not stable


if __name__=='__main__':
    with localcontext() as ctx:
        ctx.prec=220
        raise SystemExit(main())
