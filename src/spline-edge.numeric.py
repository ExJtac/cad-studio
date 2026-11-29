"""Independent original Cox polynomial contacts and tangent-line edge edits.

Expected contacts use Fraction power polynomials and Sturm isolation, not the
producer's Bezier intersections. Retained curves use Decimal Cox evaluation.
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
base=runpy.run_path(str(ROOT/'src/spline-break.numeric.py'))
conic=runpy.run_path(str(ROOT/'src/ellipse-edge.numeric.py'))
spans,domain,nearest,rational,definition=[base[k] for k in ['spans','domain','nearest','rational','definition']]
add,sub,mul,scale,value,derivative,roots=[base[k] for k in ['add','sub','multiply','scale','value','derivative','roots']]
implicit,edges,admitted=[conic[k] for k in ['implicit','edges','admitted']]
p,line,ellipse,circle,polyline=[conic[k] for k in ['p','line','ellipse','circle','polyline']]


def dec(x):
    x=F(x);return D(x.numerator)/D(x.denominator)


def spline(points,degree=2,weights=None,knots=None,form='open'):
    return {'kind':'spline','controlPoints':points,'degree':degree,'weights':weights or [1.]*len(points),
            'knots':knots or [0.]*(degree+1)+[1.]*(degree+1),'form':form}


def contacts(source,boundaries):
    out=[]
    for lo,hi,axes,w in spans(definition(source)):
        for b in boundaries:
            for boundary in edges(b):
                found=roots(implicit(boundary,axes,w))
                if found is None:raise ValueError('coincident support')
                for t in found:
                    point=tuple(value(a,t)/value(w,t) for a in axes)
                    if admitted(boundary,point):out.append((lo+(hi-lo)*t,point))
    out.sort();unique=[]
    for u,point in out:
        if not unique or abs(u-unique[-1][0])>(domain(definition(source))[1]-domain(definition(source))[0])/10**24:unique.append((u,point))
    return unique


def trim_intervals(source,boundaries,pick):
    original=definition(source);start,end=domain(original);period=end-start
    cuts=[u for u,_ in contacts(source,boundaries) if start<u<end]
    picked=nearest(original,pick)
    if picked['ambiguous']:raise ValueError('ambiguous')
    at=picked['parameter'];closed=source['form']!='open'
    if not cuts or closed and len(cuts)<2:raise ValueError('no-contact')
    if any(abs(c-at)<period/F(10**24) for c in cuts):raise ValueError('on-cut')
    low=max([c for c in cuts if c<at],default=cuts[-1]-period if closed else start)
    high=min([c for c in cuts if c>at],default=cuts[0]+period if closed else end)
    if not closed:return [[(a,b)] for a,b in [(start,low),(high,end)] if b>a]
    if high>end:high-=period;low-=period
    return [[(high,low+period)]] if low<start else [[(high,end),(start,low)]]


def endpoint_ray(source,endpoint):
    items=list(spans(definition(source)));lo,hi,axes,w=items[0 if endpoint=='start' else -1]
    t=F(0 if endpoint=='start' else 1);origin=tuple(value(a,t)/value(w,t) for a in axes)
    delta=[sub(a,scale(w,q)) for a,q in zip(axes,origin)]
    for order in range(1,source['degree']+1):
        delta=[derivative(a) for a in delta];jet=tuple(value(a,t) for a in delta)
        if any(jet):
            sign=-1 if endpoint=='start' else (-1)**(order+1)
            return origin,tuple(sign*x for x in jet),order
    raise ValueError('undefined tangent')


def extended_contact(source,boundaries,endpoint):
    origin,direction,order=endpoint_ray(source,endpoint)
    # Map a positive unbounded ray station to t/(1-t), t in [0,1).
    axes=[[q,d-q] for q,d in zip(origin,direction)];w=[F(1),F(-1)];found=[]
    for b in boundaries:
        for boundary in edges(b):
            candidates=roots(implicit(boundary,axes,w))
            if candidates is None:raise ValueError('overlap')
            for t in candidates:
                if not 0<t<1:continue
                point=tuple(value(a,t)/value(w,t) for a in axes)
                if admitted(boundary,point):found.append((t/(1-t),point))
    if not found:raise ValueError('no-contact')
    station,point=min(found)
    return origin,direction,point,order


def cases():
    out=[]
    def case(name,target,boundaries,pick=None,endpoint=None,error=None):
        out.append({'id':name,'target':{'id':'target','layerId':'0',**target},'boundaries':[{'id':f'b{i}','layerId':'0',**b} for i,b in enumerate(boundaries)],
                    'mode':'extend' if endpoint else 'trim',**({'endpoint':endpoint} if endpoint else {'pick':pick}),**({'error':error} if error else {})})
    vertical=lambda x:line(p(x,-10),p(x,10));horizontal=lambda y:line(p(-10,y),p(10,y))
    parabola=spline([p(0,0),p(1,0),p(2,2)])
    quarter=spline([p(1,0),p(1,1),p(0,1)],weights=[1.,math.sqrt(.5),1.])
    case('parabola-prefix',parabola,[vertical(1)],p(0,0))
    case('parabola-middle',parabola,[vertical(.5),vertical(1.5)],p(1,.5))
    case('parabola-circle',parabola,[circle(1)],p(0,0))
    case('parabola-ellipse',parabola,[ellipse(center=p(1,0),major=p(.75,0),ratio=.8)],p(1,.5))
    case('rational-quarter',quarter,[horizontal(.5)],p(1,0))
    case('finite-boundary-miss',parabola,[line(p(1,2),p(1,3))],p(0,0),error='no-contact')
    case('finite-boundary-endpoint',parabola,[line(p(1,.5),p(1,3))],p(0,0))
    case('finite-boundary-real-gap',parabola,[line(p(1,.5+2**-40),p(1,3))],p(0,0),error='no-contact')
    case('repeated-tangent-root',parabola,[line(p(0,-.5),p(2,1.5))],p(0,0))
    case('duplicate-witness',parabola,[vertical(1),line(p(1,-1),p(1,2))],p(0,0))
    case('finite-circular-boundary',parabola,[{'kind':'arc','center':p(0,0),'radius':1,'startAngle':0,'sweepAngle':90}],p(0,0))
    case('finite-elliptical-boundary',parabola,[ellipse(center=p(1,0),major=p(.75,0),ratio=.8,sweep=math.pi)],p(1,.5))
    case('bulge-boundary',parabola,[polyline(p(0,1),p(2,1),-1.)],p(0,0))
    for degree in [1,3,10,25]:
        target=spline([p(i,0) for i in range(degree+1)],degree)
        case(f'line-degree{degree}',target,[vertical(degree*.25),vertical(degree*.75)],p(degree*.5,0))
    case('weighted-nonuniform',spline([p(0,0),p(1,3),p(2,-1),p(4,2),p(5,0)],2,[1.,2.,1.,.5,1.],[0.,0.,0.,.25,.75,1.,1.,1.]),[vertical(1),vertical(4)],p(2,0))
    case('unclamped',spline([p(0,0),p(1,3),p(2,-1),p(4,2),p(5,0)],2,[1.,2.,1.,.5,1.],[-2.,-1.,0.,1.,2.,3.,4.,5.]),[vertical(2),vertical(3)],p(2.5,0))
    square=spline([p(0,0),p(2,0),p(2,2),p(0,2)],1,knots=[0.,1.,2.,3.,4.],form='periodic')
    case('periodic-square-top',square,[vertical(1)],p(2,2))
    case('periodic-square-wrap',square,[horizontal(1)],p(0,0))
    jump=spline([p(0,0),p(2,0),p(10,0),p(12,0)],1,knots=[0.,0.,1.,1.,2.,2.])
    case('disconnected-retained-domain',jump,[vertical(1)],p(0,0))
    for endpoint in ['start','end']:
        boundaries=[vertical(-2),vertical(4),horizontal(5)]
        case(f'parabola-extend-{endpoint}',parabola,boundaries,endpoint=endpoint)
        case(f'quarter-extend-{endpoint}',quarter,[horizontal(-1),vertical(-1)],endpoint=endpoint)
    for degree in [2,3]:
        stationary_start=spline([p(0,0)]*degree+[p(1,1)],degree)
        stationary_end=spline([p(0,0)]+[p(1,1)]*degree,degree)
        case(f'stationary-start-order{degree}',stationary_start,[vertical(-1)],endpoint='start')
        case(f'stationary-end-order{degree}',stationary_end,[vertical(2)],endpoint='end')
    case('constant-terminal-refusal',spline([p(0,0)]*3),[vertical(1)],endpoint='end',error='tangent')
    case('closed-extend-refusal',square,[vertical(3)],endpoint='end',error='closed')
    case('forward-contact-miss',quarter,[vertical(2)],endpoint='end',error='no-contact')
    for size in [2.**-20,2.**20]:
        case(f'similarity-{size}',spline([p(3*size,-2*size),p(4*size,-2*size),p(5*size,0)]),[line(p(4*size,-5*size),p(4*size,5*size))],p(3*size,-2*size))
    return out


JS=r'''
import {readFileSync,existsSync} from 'node:fs';
import {History,serializeDocument,parseDocument} from './src/cad.ts';
const planners=existsSync('./src/spline-edge-edits.ts')?await import('./src/spline-edge-edits.ts'):null;
console.log(JSON.stringify(JSON.parse(readFileSync(0,'utf8')).map(s=>{
 const h=new History();let original;
 try {
  h.execute({type:'add-many',entities:[s.target,...s.boundaries]});original=serializeDocument(h.document);const revision=h.revision;
  const command=s.mode==='trim'?{type:'trim',targetId:'target',boundaryIds:s.boundaries.map(b=>b.id),pick:s.pick,splitId:'piece'}:{type:'extend',targetId:'target',boundaryIds:s.boundaries.map(b=>b.id),endpoint:s.endpoint};
  h.execute(command);const saved=serializeDocument(h.document),pieces=h.document.entities.filter(e=>e.id==='target'||e.id==='piece');
  const plan=s.mode==='trim'?planners.trimSplineGeometry(s.target,s.boundaries,s.pick):planners.extendSplineGeometry(s.target,s.boundaries,s.endpoint);
  if(h.revision!==revision+1)throw Error('Expected one committed edit');
  if(JSON.stringify(h.document.entities.filter(e=>e.id!=='target'&&e.id!=='piece'))!==JSON.stringify(parseDocument(original).entities.slice(1)))throw Error('Boundary changed');
  if(pieces.some((e,i)=>e.id!==(i?'piece':'target')||e.layerId!=='0'))throw Error('Identity/layer changed');
  if(JSON.stringify(parseDocument(saved))!==JSON.stringify(h.document))throw Error('Native roundtrip differs');
  h.undo();if(serializeDocument(h.document)!==original)throw Error('Undo differs');h.redo();if(serializeDocument(h.document)!==saved)throw Error('Redo differs');
  return {id:s.id,pieces,plan};
 }catch(error){return {id:s.id,error:String(error),unchanged:serializeDocument(h.document)===original};}
})));
'''


def check_mapping(source,shape,mapping,counts):
    a,b=map(F,mapping['source']);lo,hi=map(F,mapping['output']);assert a<b and lo<hi
    rate=(b-a)/(hi-lo);original=definition(source);child=definition(shape)
    extent=max(max(F(q[k]) for q in source['controlPoints'])-min(F(q[k]) for q in source['controlPoints']) for k in ['x','y']) or F(1)
    for i in range(13):
        at=lo+(hi-lo)*F(i,12);u=a+(at-lo)*rate;side='left' if i==12 else 'right'
        want=rational(original,dec(u),side);got=rational(child,dec(at),side)
        for order in range(3):
            for axis in range(2):
                expected=want[order][axis]*dec(rate)**order
                allowance=dec(extent)*D('2e-9')/dec(hi-lo)**order+128*dec(math.ulp(float(expected)))
                assert abs(got[order][axis]-expected)<=allowance,('mapped-locus',i,order,axis,got[order][axis],expected)
                counts['coordinates' if order==0 else 'derivatives']+=1
    counts['intervals']+=1


def main():
    names=sorted(set(['src/cad.ts','src/spline.ts','src/bernstein.ts','src/edge-edits.ts','src/polyline-intersections.ts',*[str(p.relative_to(ROOT)) for pattern in ['spline-*edits.ts','spline-*contacts.ts','spline-*projection.ts','*contact*.ts'] for p in (ROOT/'src').glob(pattern)]]))
    hashes=lambda:{n:hashlib.sha256((ROOT/n).read_bytes()).hexdigest() for n in names}
    before=hashes();inputs=cases();run=subprocess.run([os.environ.get('CAD_NODE','node'),'--experimental-strip-types','--input-type=module','--eval',JS],cwd=ROOT,input=json.dumps(inputs),capture_output=True,text=True,check=True)
    outputs=json.loads(run.stdout);counts={'cases':0,'coordinates':0,'derivatives':0,'intervals':0,'extensions':0,'refusals':0};failures=[]
    for s,o in zip(inputs,outputs,strict=True):
        try:
            if s.get('error'):
                assert 'error' in o and o['unchanged'],o
                message=o['error'].lower();assert not any(text in message for text in ['do not edit splines','targets must be lines','not implemented']),o
                words={'no-contact':['no ','do not cut','does not cut'],'tangent':['tangent','constant'],'closed':['closed','open','endpoint']}[s['error']]
                assert any(word in message for word in words),o
                counts['refusals']+=1;counts['cases']+=1;continue
            assert 'error' not in o,o
            if s['mode']=='trim':
                expected=trim_intervals(s['target'],s['boundaries'],s['pick']);assert len(expected)==len(o['pieces'])
                for shape,maps,wanted in zip(o['pieces'],o['plan']['intervals'],expected,strict=True):
                    assert shape['degree']==s['target']['degree']
                    assert len(maps)==len(wanted),(maps,wanted)
                    period=domain(definition(s['target']))[1]-domain(definition(s['target']))[0]
                    for mapping,interval in zip(maps,wanted,strict=True):
                        assert all(abs(F(got)-want)<=period/F(10**10) for got,want in zip(mapping['source'],interval)),(mapping,interval)
                        check_mapping(s['target'],shape,mapping,counts)
            else:
                shape=o['pieces'][0];plan=o['plan'];assert len(o['pieces'])==1 and shape['degree']==s['target']['degree']
                for mapping in plan['intervals']:check_mapping(s['target'],shape,mapping,counts)
                origin,direction,endpoint,order=extended_contact(s['target'],s['boundaries'],s['endpoint']);lo,hi=map(F,plan['extension']);assert lo<hi
                a,b=(endpoint,origin) if s['endpoint']=='start' else (origin,endpoint);length=sum((x-y)**2 for x,y in zip(a,b));last=F(-1)
                for i in range(17):
                    at=lo+(hi-lo)*F(i,16);got=rational(definition(shape),dec(at),'left' if i==16 else 'right')[0]
                    delta=[dec(b[j]-a[j]) for j in range(2)];offset=[got[j]-dec(a[j]) for j in range(2)]
                    station=sum(x*y for x,y in zip(offset,delta))/dec(length)
                    assert D('-1e-10')<=station<=D('1.0000000001') and station+ D('1e-10')>=dec(last)
                    assert abs(offset[0]*delta[1]-offset[1]*delta[0])<=dec(length)*D('1e-9')
                    if i in [0,16]:assert abs(station-D(i//16))<D('1e-9')
                    last=F(station);counts['coordinates']+=2
                counts['extensions']+=1
            counts['cases']+=1
        except Exception as error:failures.append({'id':s['id'],'error':repr(error)})
    stable=before==hashes();print(json.dumps({'cases':len(inputs),'passed':counts,'sourceStable':stable,'sourceFiles':before,'failures':failures},indent=2));return bool(failures) or not stable


if __name__=='__main__':
    with localcontext() as ctx:
        ctx.prec=150
        raise SystemExit(main())
