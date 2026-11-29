"""Independent original-curve and complete interval checks for native mixed Join.

Native rational curves use the separate Decimal Cox evaluator. Conics use their
original analytic support and angular traversal, not the produced control frame.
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


def spline(identifier,points,degree,knots=None,weights=None):
    return {'id':identifier,'layerId':'0','kind':'spline','form':'open','degree':degree,'controlPoints':points,
            'knots':knots or [0.]*(degree+1)+[1.]*(degree+1),'weights':weights or [1.]*len(points)}


def line(identifier,start,end):return {'id':identifier,'layerId':'0','kind':'line','start':start,'end':end}
def definition(s):return {'points':s['controlPoints'],'degree':s['degree'],'options':{k:s[k] for k in ['form','knots','weights']}}
def domain(s):return (F(s['knots'][s['degree']]),F(s['knots'][len(s['controlPoints'])])) if s['kind']=='spline' else (F(0),F(1))
def dec(f):return D(f.numerator)/D(f.denominator)


def cases():
    out=[]
    def add(name,entities,mode='source',order=None):
        out.append({'id':name,'entities':entities,'mode':mode,'order':order or [e['id'] for e in entities]})
    for degree in [1,2,3,10,25]:
        points=[p(i,(i*(degree-i))%5) for i in range(degree+1)]
        s=spline('s',points,degree,weights=[1.+i/10 for i in range(degree+1)])
        add(f'weighted-degree-{degree}',[s,line('before',p(-2,0),points[0]),line('after',p(degree+2,points[-1]['y']),points[-1])],order=['before','s','after'])
    a=spline('s',[p(0,0),p(1,3),p(2,0)],2,weights=[1.,2.,1.])
    b=spline('b',[p(5,0),p(4,-2),p(3,1),p(2,0)],3,[-2.]*4+[3.]*4,[2.,1.,.5,4.])
    add('mixed-degree-reversed',[a,b])
    add('cycle',[a,line('b',p(2,0),p(0,0))])
    narrow=spline('s',[p(0,0),p(1,3),p(2,-2),p(3,1),p(4,0)],2,[0.,0.,0.,1e-200,.5,1.,1.,1.],[1.,2.,.5,3.,1.])
    add('narrow-domain-after-prepend',[narrow,line('before',p(-2,0),p(0,0)),line('after',p(4,0),p(6,0))],order=['before','s','after'])
    quarter=spline('s',[p(1,0),p(1,1),p(0,1)],2,weights=[1.,math.sqrt(.5),1.])
    arc={'id':'arc','layerId':'0','kind':'arc','center':p(-1,1),'radius':1.,'startAngle':0.,'sweepAngle':90.}
    ellipse={'id':'ellipse','layerId':'0','kind':'ellipse','center':p(-3,2),'majorAxis':p(2,0),'ratio':.5,'startParameter':0.,'sweepParameter':math.pi/2}
    poly={'id':'poly','layerId':'0','kind':'polyline','closed':False,'vertices':[{'point':p(-3,3),'bulge':.5,'width':{'start':.25,'end':.5}},{'point':p(-5,3),'bulge':-2.},{'point':p(-6,4),'bulge':2.,'width':{'start':2.,'end':3.}}]}
    for mode in ['source','multiple']:
        add(f'all-kinds-{mode}',[quarter,arc,ellipse,poly],mode)
    rotated={'id':'ellipse','layerId':'0','kind':'ellipse','center':p(10,-5),'majorAxis':p(3,4),'ratio':.5,'startParameter':math.pi/2,'sweepParameter':1.5*math.pi}
    add('rotated-major-ellipse',[spline('s',[p(6,-4),p(6,-3.5),p(8,-3.5)],2),rotated])
    # Equivalent unit quarter curves under exact power-of-two similarities.
    original=out[-3]
    for size in [2.**-20,2.**20]:
        entities=json.loads(json.dumps(original['entities']))
        def point(q):return p((q['x']+3)*size,(q['y']-7)*size)
        for entity in entities:
            if entity['kind']=='spline':entity['controlPoints']=[point(q) for q in entity['controlPoints']]
            elif entity['kind']=='arc':entity['center']=point(entity['center']);entity['radius']*=size
            elif entity['kind']=='ellipse':
                entity['center']=point(entity['center']);entity['majorAxis']={k:v*size for k,v in entity['majorAxis'].items()}
            else:
                for vertex in entity['vertices']:
                    vertex['point']=point(vertex['point'])
                    if 'width' in vertex:vertex['width']={k:v*size for k,v in vertex['width'].items()}
        add(f'similarity-{size}',entities)
    for gap in [0.,2.**-50]:
        add(f'cardinal-contact-{gap}',[spline('s',[p(0,0),p(1+gap,0)],1),{**arc,'center':p(0,0)}])
        out[-1]['expectedNoop']=gap!=0
    ell={'id':'s','layerId':'0','kind':'ellipse','center':p(3,-2),'majorAxis':p(4,0),'ratio':.5,'startParameter':0.,'sweepParameter':math.pi/2}
    for antipodal in [False,True]:
        candidate={**ell,'id':'e','majorAxis':p(-4 if antipodal else 4,0),'startParameter':0. if antipodal else math.pi}
        add(f'ellipse-gap-{antipodal}',[ell,candidate],mode='ellipse')
        out[-1]['expectedSweep']=1.5*math.pi
    add('ellipse-close',[ell],mode='ellipse-close');out[-1]['expectedSweep']=2*math.pi
    circle={**ell,'majorAxis':p(5,0),'ratio':1.,'sweepParameter':math.pi/4}
    add('circular-ellipse-basis',[circle,{**circle,'id':'e','majorAxis':p(3,4)}],mode='ellipse')
    out[-1]['expectedSweep']=math.atan2(4,3)+math.pi/4
    for shift in [0.,1e6,1e12,1e16]:
        s=spline('s',[p(shift-100,0),p(shift,0)],1)
        poly={'id':'poly','layerId':'0','kind':'polyline','closed':False,'vertices':[{'point':p(shift,0),'bulge':.5},{'point':p(shift+100,100),'bulge':0.}]}
        add(f'translated-bulge-{shift}',[s,poly]);out[-1]['expectedPrecision']=shift==1e16
    return out


def analytic_frame(entity,segment=None):
    kind=entity['kind']
    if kind=='arc':
        return {'center':entity['center'],'major':p(entity['radius'],0),'minor':p(0,entity['radius']),
                'start':math.radians(entity['startAngle']),'sweep':math.radians(entity['sweepAngle'])}
    if kind=='ellipse':
        a=entity['majorAxis'];r=entity['ratio']
        return {'center':entity['center'],'major':a,'minor':p(-a['y']*r,a['x']*r),'start':entity['startParameter'],'sweep':entity['sweepParameter']}
    if kind=='polyline':
        first=entity['vertices'][segment];last=entity['vertices'][segment+1];bulge=F(first['bulge']);a=first['point'];b=last['point']
        if not bulge:return {'line':(a,b)}
        dx,dy=F(b['x'])-F(a['x']),F(b['y'])-F(a['y'])
        offset=(1-bulge*bulge)/(4*bulge)
        cx=(F(a['x'])+F(b['x']))/2-dy*offset;cy=(F(a['y'])+F(b['y']))/2+dx*offset
        radius=((dec(dx*dx+dy*dy)*(1+dec(bulge)**2)**2)/(16*dec(bulge)**2)).sqrt()
        return {'center':{'x':dec(cx),'y':dec(cy)},'major':{'x':radius,'y':D(0)},'minor':{'x':D(0),'y':radius},
                'start':math.atan2(float(F(a['y'])-cy),float(F(a['x'])-cx)),'sweep':4*math.atan(float(bulge))}
    return {'line':(entity['start'],entity['end'])}


JS=r'''
import {readFileSync} from 'node:fs';import {History} from './src/cad.ts';import {joinGeometry,joinMultipleGeometry} from './src/join.ts';
console.log(JSON.stringify(JSON.parse(readFileSync(0,'utf8')).map(sample=>{
 const history=new History();history.execute({type:'add-many',entities:sample.entities});const inputs=history.document.entities,before=history.document;
 try{const close=sample.mode==='ellipse-close';const plan=sample.mode==='multiple'?joinMultipleGeometry(inputs).plans[0]:joinGeometry(inputs[0],inputs.slice(1),close);
 const result=sample.mode==='multiple'?history.joinMultiple(inputs.map(e=>e.id)):history.joinEntities(inputs[0].id,inputs.slice(1).map(e=>e.id),close);
 const after=history.document;if(result.changed){history.undo();if(JSON.stringify(history.document)!==JSON.stringify(before))throw Error('Undo mismatch');history.redo();if(JSON.stringify(history.document)!==JSON.stringify(after))throw Error('Redo mismatch');}return {inputs,plan,result,after,unchanged:after===before}}
 catch(error){return {error:String(error),unchanged:history.document===before}}
})));
'''


def main():
    paths=['src/join.ts','src/join-spline.ts','src/spline.ts','src/spline-edit.ts','src/ellipse.ts','src/analytic.ts','src/angles.ts','src/cad.ts']
    hashes=lambda:{s:hashlib.sha256((ROOT/s).read_bytes()).hexdigest() for s in paths}
    before=hashes();inputs=cases();run=subprocess.run([os.environ.get('CAD_NODE','node'),'--experimental-strip-types','--input-type=module','--eval',JS],cwd=ROOT,input=json.dumps(inputs),capture_output=True,text=True,check=True)
    outputs=json.loads(run.stdout);counts={'cases':0,'intervals':0,'coordinates':0,'derivatives':0,'conicSupport':0,'noOps':0,'ellipseSources':0,'precisionRefusals':0};failures=[]
    for case,output in zip(inputs,outputs,strict=True):
        try:
            if case.get('expectedPrecision'):
                # The first half-arc tangent intersection is x=start+43.75,
                # y=-6.25. Its translated x cannot be stored faithfully by
                # the declared equal-end-weight quadratic conversion.
                ideal=F(case['entities'][1]['vertices'][0]['point']['x'])+F(175,4)
                assert abs(F(float(ideal))-ideal)>=F(1,4)
                assert 'error' in output and 'precision' in output['error'].lower() and output['unchanged'],output
                counts['precisionRefusals']+=1;counts['cases']+=1;continue
            assert 'error' not in output,output
            original={s['id']:s for s in output['inputs']};plan=output['plan'];shape=plan['shape']
            if case.get('expectedNoop'):
                assert not output['result']['changed'] and output['unchanged']
                assert not plan['consumedIds'] and any(s['id']=='arc' for s in plan['skipped'])
                assert shape==output['inputs'][0]
                counts['noOps']+=1;counts['cases']+=1;continue
            if case['mode'].startswith('ellipse') or case['id']=='circular-ellipse-basis':
                assert len(output['after']['entities'])==1 and shape['kind']=='ellipse',output
                source=original['s'];assert shape['center']==source['center'] and shape['majorAxis']==source['majorAxis'] and shape['ratio']==source['ratio']
                assert shape['startParameter']==source['startParameter']
                assert abs(shape['sweepParameter']-case['expectedSweep'])<1e-13
                assert set(plan['consumedIds'])==set(original)-{'s'}
                counts['ellipseSources']+=1;counts['cases']+=1;continue
            assert shape['kind']=='spline'
            assert len(output['after']['entities'])==1
            actual=output['after']['entities'][0];assert actual['id']=='s' and actual['layerId']=='0'
            intervals=plan['intervals'];assert intervals
            assert domain(actual)==(F(intervals[0]['output'][0]),F(intervals[-1]['output'][1]))
            assert all(a['output'][1]==b['output'][0] for a,b in zip(intervals,intervals[1:]))
            order=[];coverage={}
            for interval in intervals:
                identifier=interval['sourceId'];source=original[identifier];segment=interval.get('sourceSegment');key=(identifier,segment)
                if not order or order[-1]!=identifier:order.append(identifier)
                lo,hi=map(F,interval['output']);a,b=map(F,interval['source']);assert lo<hi and a!=b
                coverage.setdefault(key,[]).append((a,b));counts['intervals']+=1
                frame=None if source['kind']=='spline' else analytic_frame(source,segment)
                conic=frame is not None and 'center' in frame
                assert interval['parameterization']==('rational-angle' if conic else 'affine')
                if conic:
                    half=float(b-a)*frame['sweep']/2
                    assert abs(half)<=math.pi/4+1e-12
                    assert abs(interval['conicWeight']-math.cos(half))<1e-12
                for i in range(17):
                    t=F(i,16);u=lo+(hi-lo)*t;side='left' if i==16 else 'right'
                    value,first,second=rational(definition(actual),dec(u),side)
                    fraction=a+(b-a)*t
                    if conic:
                        turn=2*math.atan2(float(t)*math.sin(half),1-float(t)+float(t)*math.cos(half))
                        fraction=F(float(a)+turn/frame['sweep'])
                        theta=frame['start']+float(fraction)*frame['sweep'];c,s=math.cos(theta),math.sin(theta)
                        want=tuple(D(frame['center'][k])+D(frame['major'][k])*D(c)+D(frame['minor'][k])*D(s) for k in ['x','y'])
                        extent=max(math.hypot(*frame['major'].values()),math.hypot(*frame['minor'].values()))
                        for axis,k in enumerate(['x','y']):
                            assert abs(value[axis]-want[axis])<=D(extent)*D('2e-10')+D(math.ulp(float(want[axis])))*64,('conic',identifier,i,axis,str(value[axis]),str(want[axis]))
                        # Independently check analytic conic support, away from world-origin scaling.
                        x=value[0]-D(frame['center']['x']);y=value[1]-D(frame['center']['y']);ma,mi=frame['major'],frame['minor']
                        determinant=D(ma['x'])*D(mi['y'])-D(ma['y'])*D(mi['x'])
                        ca=(x*D(mi['y'])-y*D(mi['x']))/determinant;sa=(D(ma['x'])*y-D(ma['y'])*x)/determinant
                        assert abs(ca*ca+sa*sa-1)<D('5e-9');counts['conicSupport']+=1
                    else:
                        rate=(b-a)/(hi-lo)
                        if source['kind']=='spline':
                            source_side=('right' if side=='left' else 'left') if rate<0 else side
                            want0,want1,want2=rational(definition(source),dec(fraction),source_side)
                            wanted=[want0,tuple(v*dec(rate) for v in want1),tuple(v*dec(rate)**2 for v in want2)]
                            points=source['controlPoints']
                        else:
                            start,end=frame['line'];points=[start,end]
                            wanted=[tuple(D(start[k])+(D(end[k])-D(start[k]))*dec(fraction) for k in ['x','y']),tuple((D(end[k])-D(start[k]))*dec(rate) for k in ['x','y']),(D(0),D(0))]
                        for degree,got in enumerate([value,first,second]):
                            for axis,k in enumerate(['x','y']):
                                spread=max(D(q[k]) for q in points)-min(D(q[k]) for q in points)
                                allowance=max(spread,D('1e-100'))/dec(hi-lo)**degree*D('5e-10')+D(math.ulp(float(wanted[degree][axis])))*64
                                assert abs(got[axis]-wanted[degree][axis])<=allowance,('affine',identifier,i,degree,axis,str(got[axis]),str(wanted[degree][axis]))
                                if degree:counts['derivatives']+=1
                    counts['coordinates']+=2
            assert order==case['order'],(order,case['order'])
            expected_keys={(s['id'],i) for s in original.values() if s['kind']=='polyline' for i in range(len(s['vertices'])-1)}|{(s['id'],None) for s in original.values() if s['kind']!='polyline'}
            assert set(coverage)==expected_keys
            for key,parts in coverage.items():
                s=original[key[0]];start,end=domain(s)
                assert (parts[0][0],parts[-1][1]) in [(start,end),(end,start)],(key,parts,(start,end))
                assert all(a[1]==b[0] for a,b in zip(parts,parts[1:])),('missing interval',key,parts)
                assert all((b-a)*(parts[0][1]-parts[0][0])>0 for a,b in parts)
            assert shape['degree']==max(max(s['degree'] if s['kind']=='spline' else 1 if s['kind']=='line' else 2 for s in original.values()),1)
            counts['cases']+=1
        except Exception as e:failures.append({'id':case['id'],'error':repr(e)})
    stable=before==hashes();print(json.dumps({'cases':len(inputs),'passed':counts,'sourceStable':stable,'sourceFiles':before,'failures':failures},indent=2));return bool(failures) or not stable


if __name__=='__main__':
    with localcontext() as ctx:
        ctx.prec=240
        raise SystemExit(main())
