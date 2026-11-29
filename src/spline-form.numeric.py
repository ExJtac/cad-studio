"""Independent native control-spline form policies and exact geometry checks.

Expected periodic knots are computed with Fraction; original and edited curves
are evaluated with the separate Decimal Cox oracle, including both knot sides.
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
rational,p=oracle['rational'],oracle['p']


def definition(spline):
    return {'points':spline['controlPoints'],'degree':spline['degree'],
            'options':{k:spline[k] for k in ['form','knots','weights']}}


def domain(sample):
    knots=sample['options']['knots']
    return (knots[0],knots[-1]) if sample['options']['form']=='periodic' else (knots[sample['degree']],knots[len(sample['points'])])


def rebuild(sample):
    start,end=domain(sample)
    knots=[start,*[k for k in sample['options']['knots'] if start<k<end],end]
    while len(knots)<len(sample['points'])+1:
        choices=[]
        for i,(a,b) in enumerate(zip(knots,knots[1:])):
            middle=float((F(a)+F(b))/2)
            if a<middle<b:choices.append((F(b)-F(a),-i,middle))
        if not choices:raise ValueError('No representable periodic knot')
        _,negative_index,middle=max(choices)
        knots.insert(1-negative_index,middle)
    return {**sample,'options':{**sample['options'],'form':'periodic','knots':knots}}


def samples():
    curves=[]
    def add(name,points,degree,knots,weights=None,form='open'):
        curves.append({'id':name,'points':points,'degree':degree,'options':{'knots':knots,'weights':weights or [1.]*len(points),'form':form}})
    for degree in [1,2,3,10,25]:
        for wide in [False,True]:
            knots=[-1e100,-6e99,-1e99,3e99,8e99,1e100] if wide else [0.,.1,.25,.5,.8,1.]
            add(f'periodic-{degree}-{wide}',[p(0,0),p(2,4),p(9,3),p(5,-2),p(12,1)],degree,knots,[1.,2.,.5,3.,1.],'periodic')
        add(f'open-{degree}',[p(i,(-1)**i*(i%3)) for i in range(degree+1)],degree,[0.]*(degree+1)+[1.]*(degree+1),[1.+i/10 for i in range(degree+1)])
    add('closed-single-quadratic',[p(0,0),p(2,3),p(0,0)],2,[0.]*3+[1.]*3,[1.,2.,3.],'closed')
    add('closed-single-cubic',[p(0,0),p(3,4),p(-2,4),p(0,0)],3,[0.]*4+[1.]*4,[1.,2.,.5,3.],'closed')
    add('closed-nonuniform',[p(0,0),p(1,3),p(2,2),p(3,-1),p(0,0)],2,[0.,0.,0.,.2,.7,1.,1.,1.],[1.,2.,.5,3.,2.],'closed')
    add('open-unclamped',[p(0,0),p(2,3),p(4,-2),p(6,1),p(8,0)],2,[-3.,-2.,-1.,0.,.5,1.,2.,3.],[1.,2.,.5,3.,1.])
    add('periodic-full-knot',[p(0,0),p(1,0),p(1,1),p(0,1)],1,[0.,1.,1.,2.,3.],form='periodic')
    return curves


def cases():
    result=[]
    for sample in samples():
        start,end=domain(sample)
        operations=[{'kind':'open-control'},{'kind':'nonperiodic-control'},{'kind':'periodic-control'},{'kind':'close-control','form':'closed'}]
        if sample['options']['form']!='open':operations.append({'kind':'open-control','end':float(F(start)+(F(end)-F(start))*F(3,8))})
        for operation in operations:result.append({'sample':sample,'operation':operation})
    return result


JS=r'''
import {readFileSync} from 'node:fs';import {createControlSpline} from './src/spline.ts';import {planSplineEdit} from './src/spline-edit.ts';
console.log(JSON.stringify(JSON.parse(readFileSync(0,'utf8')).map(({sample,operation})=>{
 const source=createControlSpline(sample.points,sample.degree,sample.options),before=JSON.stringify(source);
 try{const result=planSplineEdit(source,operation);return {spline:result.spline,noOp:result.spline===source,unchanged:JSON.stringify(source)===before}}
 catch(error){return {error:String(error),unchanged:JSON.stringify(source)===before}}
})));
'''


def fingerprints():
    return {s:hashlib.sha256((ROOT/s).read_bytes()).hexdigest() for s in ['src/spline.ts','src/spline-edit.ts','src/analytic.ts']}


def main():
    before=fingerprints();inputs=cases()
    run=subprocess.run([os.environ.get('CAD_NODE','node'),'--experimental-strip-types','--input-type=module','--eval',JS],
                       cwd=ROOT,input=json.dumps(inputs),text=True,capture_output=True,check=True)
    outputs=json.loads(run.stdout);failures=[];counts={'operations':0,'noOps':0,'pointCoordinates':0,'derivativeCoordinates':0,'periodicSeams':0}
    for case,output in zip(inputs,outputs,strict=True):
        sample,operation=case['sample'],case['operation'];form=sample['options']['form'];kind=operation['kind']
        try:
            assert output['unchanged'];assert 'error' not in output,output
            actual=definition(output['spline']);expected=sample;lo,hi=domain(sample)
            target=form;noop=False
            if kind=='open-control':
                if form=='open':noop=True
                else:
                    interior=sorted(set(k for k in sample['options']['knots'] if lo<k<hi))
                    hi=operation.get('end',interior[-1] if interior else float((F(lo)+(sample['degree']-1)*F(hi))/sample['degree']))
                    target='open'
            elif kind=='nonperiodic-control':
                if form=='periodic':target='closed'
                else:noop=True
            elif kind=='periodic-control':
                if form=='periodic':noop=True
                else:expected=rebuild(sample);target='periodic'
            elif form=='closed':noop=True
            elif form=='periodic':target='closed'
            else:expected=rebuild(sample);target='closed'
            assert output['noOp']==noop,(kind,form,output['noOp'])
            if noop:counts['noOps']+=1
            assert domain(actual)==(lo,hi),(domain(actual),(lo,hi))
            assert actual['degree']==sample['degree'] and actual['options']['form']==target
            assert 'fit' not in output['spline'],'Implicit cubic fit conversion'
            if kind=='periodic-control' and not noop:
                assert actual['points']==sample['points']
                assert actual['options']['weights']==sample['options']['weights']
                assert actual['options']['knots']==expected['options']['knots']
            if target=='closed' and not noop:
                knots=actual['options']['knots'];order=sample['degree']+1
                assert knots[:order]==[lo]*order and knots[-order:]==[hi]*order
            low,high=D(lo),D(hi)
            sites={low,high,*[low+(high-low)*D(i)/12 for i in range(1,12)]}
            sites.update(D(k) for k in expected['options']['knots'] if low<D(k)<high)
            for u in sorted(sites):
                for side in (['right'] if u==low else ['left'] if u==high else ['left','right']):
                    want=rational(expected,u,side);got=rational(actual,u,side)
                    boundaries=sorted({low,high,*[D(k) for k in expected['options']['knots'] if low<D(k)<high]})
                    interval=next(b-a for a,b in zip(boundaries,boundaries[1:]) if a<=u<b) if side=='right' else next(b-a for a,b in zip(boundaries,boundaries[1:]) if a<u<=b)
                    for order in range(3):
                        for axis,key in enumerate(['x','y']):
                            coords=[D(p[key]) for p in expected['points']]
                            allowance=(max(coords)-min(coords))/interval**order*D('5e-11')+D(math.ulp(float(want[order][axis])))*128
                            assert abs(got[order][axis]-want[order][axis])<=allowance,('geometry',str(u),side,order,axis,str(got[order][axis]),str(want[order][axis]))
                            counts['pointCoordinates' if order==0 else 'derivativeCoordinates']+=1
            if target=='periodic' and not noop:
                start,end=map(D,domain(actual));left=rational(actual,start);right=rational(actual,end,'left')
                for order in range(min(2,actual['degree']-1)+1):
                    for axis,key in enumerate(['x','y']):
                        variation=max(D(p[key]) for p in actual['points'])-min(D(p[key]) for p in actual['points'])
                        assert abs(left[order][axis]-right[order][axis])<=variation/(end-start)**order*D('1e-50')
                counts['periodicSeams']+=1
            counts['operations']+=1
        except Exception as error:failures.append({'id':sample['id'],'operation':operation,'error':repr(error)})
    stable=before==fingerprints()
    print(json.dumps({'cases':len(inputs),'passed':counts,'sourceStable':stable,'sourceFiles':before,'failures':failures},indent=2))
    return bool(failures) or not stable


if __name__=='__main__':
    with localcontext() as context:
        context.prec=400
        raise SystemExit(main())
