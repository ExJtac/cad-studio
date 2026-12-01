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


def contacts(source,boundaries,finite=True):
    out=[]
    for lo,hi,axes,w in spans(definition(source)):
        for b in boundaries:
            for boundary in edges(b):
                found=roots(implicit(boundary,axes,w))
                if found is None:
                    if boundary['kind']!='line':raise ValueError('coincident support')
                    a,b=boundary['start'],boundary['end'];delta=[F(b[k])-F(a[k]) for k in ['x','y']]
                    length=sum(x*x for x in delta)
                    along=add(*[scale(sub(axis,scale(w,F(a[k]))),d) for axis,k,d in zip(axes,['x','y'],delta)])
                    low,high=roots(along),roots(sub(along,scale(w,length)))
                    if low is None or high is None:raise ValueError('constant coincident station')
                    found=sorted(set([F(0),F(1),*low,*high]))
                    for left,right in zip(found,found[1:]):
                        t=(left+right)/2;station=value(along,t)/(value(w,t)*length)
                        if 0<=station<=1:raise ValueError('positive finite overlap')
                for t in found:
                    point=tuple(value(a,t)/value(w,t) for a in axes)
                    if not finite or admitted(boundary,point):out.append((lo+(hi-lo)*t,point))
    out.sort();unique=[]
    for u,point in out:
        if not unique or abs(u-unique[-1][0])>(domain(definition(source))[1]-domain(definition(source))[0])/10**24:unique.append((u,point))
    return unique


def trim_intervals(source,boundaries,pick,cuts=None):
    original=definition(source);start,end=domain(original);period=end-start
    cuts=[u for u in ([u for u,_ in contacts(source,boundaries)] if cuts is None else cuts) if start<u<end]
    picked=None
    # At a clamped Bezier endpoint, strict coordinate separation of every
    # other positive-weight control proves zero distance uniquely. Avoid an
    # extent-scaled numerical tie threshold for huge control excursions.
    if len(source['controlPoints'])==source['degree']+1:
        points=source['controlPoints']
        for index,u in [(0,start),(-1,end)]:
            if points[index]!=pick:continue
            others=points[1:] if index==0 else points[:-1]
            if any(all(F(q[k])>F(pick[k]) for q in others) or all(F(q[k])<F(pick[k]) for q in others) for k in ['x','y']):
                picked={'parameter':u,'ambiguous':False};break
    if picked is None:picked=nearest(original,pick)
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
    case('disconnected-irrelevant-cut',jump,[vertical(11)],p(1,0),error='no-contact')
    exact_quarter=spline([p(1,0),p(1,1),p(0,1)],weights=[1.,1.,2.])
    case('coincident-circle-overlap',exact_quarter,[circle(1)],p(1,0),error='overlap')
    case('coincident-circle-disjoint',exact_quarter,[{'kind':'arc','center':p(0,0),'radius':1.,'startAngle':180.,'sweepAngle':90.}],p(1,0),error='no-contact')
    case('coincident-circle-endpoint-touch',exact_quarter,[{'kind':'arc','center':p(0,0),'radius':1.,'startAngle':90.,'sweepAngle':90.}],p(1,0),error='no-contact')
    for endpoint in ['start','end']:
        boundaries=[vertical(-2),vertical(4),horizontal(5)]
        case(f'parabola-extend-{endpoint}',parabola,boundaries,endpoint=endpoint)
        case(f'quarter-extend-{endpoint}',quarter,[horizontal(-1),vertical(-1)],endpoint=endpoint)
    for degree in [2,3]:
        stationary_start=spline([p(0,0)]*degree+[p(1,1)],degree)
        stationary_end=spline([p(0,0)]+[p(1,1)]*degree,degree)
        case(f'stationary-start-order{degree}',stationary_start,[vertical(-1)],endpoint='start')
        case(f'stationary-end-order{degree}',stationary_end,[vertical(2)],endpoint='end')
    case('constant-terminal-refusal',spline([p(0,0),p(1,1),p(1,1)],1,knots=[0.,0.,1.,2.,2.]),[vertical(2)],endpoint='end',error='tangent')
    case('closed-extend-refusal',square,[vertical(3)],endpoint='end',error='closed')
    case('forward-contact-miss',quarter,[vertical(2)],endpoint='end',error='no-contact')
    for size in [2.**-20,2.**20]:
        case(f'similarity-{size}',spline([p(3*size,-2*size),p(4*size,-2*size),p(5*size,0)]),[line(p(4*size,-5*size),p(4*size,5*size))],p(3*size,-2*size))
    case('spline-boundary-line-trim',line(p(-2,.5),p(2,.5)),[quarter],p(-1,.5))
    case('spline-boundary-line-extend-end',line(p(-2,.5),p(-1,.5)),[quarter],endpoint='end')
    case('spline-boundary-line-extend-start',line(p(2,.5),p(3,.5)),[quarter],endpoint='start')
    symmetric=spline([p(-4,8),p(0,-8),p(4,8)])
    case('spline-boundary-circle',circle(5),[symmetric],p(0,5))
    case('spline-boundary-arc',{'kind':'arc','center':p(0,0),'radius':5.,'startAngle':0.,'sweepAngle':180.},[symmetric],p(0,5))
    arch=spline([p(-6,-3),p(0,6),p(6,-3)])
    case('spline-boundary-ellipse-trim',ellipse(),[arch],p(0,2))
    horizontal_spline=lambda y:spline([p(-6,y),p(-2,y),p(2,y),p(6,y)],3)
    case('spline-boundary-ellipse-extend',ellipse(sweep=math.pi/4),[horizontal_spline(1.8)],endpoint='end')
    width={'start':2.,'end':6.}
    case('spline-boundary-wide-line-trim',polyline(p(-2,.5),p(2,.5),width=width),[quarter],p(-1,.5))
    case('spline-boundary-wide-line-extend',polyline(p(-2,.5),p(-1,.5),width=width),[quarter],endpoint='end')
    case('spline-boundary-wide-bulge-trim',polyline(p(-5,0),p(5,0),1.,width),[horizontal_spline(-3)],p(0,-5))
    case('spline-boundary-wide-bulge-extend-end',polyline(p(-5,0),p(0,-5),math.sqrt(2)-1,width),[horizontal_spline(-3)],endpoint='end')
    case('spline-boundary-wide-bulge-extend-start',polyline(p(0,-5),p(5,0),math.sqrt(2)-1,width),[horizontal_spline(-3)],endpoint='start')
    # Exact integer Bernstein controls for x=105t,y=T7(x). At theta=11.25
    # degrees, y=cos(7 theta)=sin(theta), proving the unit-circle contact.
    values=[0,-105,-210,1851885,7408380,-68049828525,-408373056630,9004013334476265]
    high=spline([p(15*i,y) for i,y in enumerate(values)],7)
    for gap in [0.,2.**-30]:
        boundary={'kind':'arc','center':p(0,0),'radius':1.,'startAngle':11.25+gap,'sweepAngle':1.}
        case(f'degree7-finite-angle-endpoint-{gap}',high,[boundary],p(0,0),error='no-contact' if gap else None)
    cyclic_gap=spline([p(0,0),p(2,0),p(2,2),p(0,0)],1,knots=[0.,0.,1.,1.,2.,2.],form='closed')
    for name,pick,wanted in [('seam',p(0,0),[[(.5,1.5)]]),('before-gap',p(1.8,0),[[(1.,2.),(0.,.5)]]),('after-gap',p(1.8,1.8),[[(1.5,2.),(0.,1.)]])]:
        case('disconnected-cycle-'+name,cyclic_gap,[vertical(1)],pick);out[-1]['expectedIntervals']=wanted
    case('disconnected-cycle-single-cut',cyclic_gap,[horizontal(1)],p(0,0));out[-1]['expectedIntervals']=[[(1.,1.5)]]
    weighted25=spline([p(i,((i*13)%11)-5) for i in range(26)],25,weights=[1.+(i%3)/2 for i in range(26)])
    case('weighted-degree25-finite-line',weighted25,[vertical(6)],p(0,-5))
    vertical_spline=spline([p(2,-5),p(2,0),p(2,5)])
    case('mixed-native-spline-ellipse-duplicate',ellipse(),[vertical_spline,vertical(2)],p(4,0))
    gap=2.**-35
    case('mixed-native-spline-ellipse-real-gap',ellipse(),[vertical_spline,vertical(2+gap)],p(2+gap/2,math.sqrt(3)),error='precision');out[-1]['gapPrecision']=gap
    gap=2.**-18
    case('mixed-native-spline-ellipse-working-gap',ellipse(),[vertical_spline,vertical(2+gap)],p(2+gap/2,math.sqrt(3)))
    for name,other in [('same',vertical_spline),('reversed',{**vertical_spline,'controlPoints':vertical_spline['controlPoints'][::-1]}),('scaled-weight',{**vertical_spline,'weights':[8.,8.,8.]})]:
        case('spline-ellipse-duplicate-'+name,ellipse(),[vertical_spline,other],p(4,0))
    case('mixed-native-spline-bulge-duplicate',polyline(p(-5,0),p(5,0),1.,width),[horizontal_spline(-3),horizontal(-3)],p(0,-5))
    touch=spline([p(-.5,0),p(.25,0),p(0,0),p(-.25,0)],3)
    case('coincident-line-isolated-interior-touch',touch,[line(p(0,0),p(1,0))],p(-.5,0))
    case('coincident-line-positive-overlap-control',touch,[line(p(-.125,0),p(1,0))],p(-.5,0),error='overlap')
    translated=spline([p(-7e15,0),p(3e15,0)],1)
    case('translated-native-cut-refusal',translated,[vertical(0)],p(-7e15,0),error='precision')
    case('translated-native-cut-working',translated,[vertical(-2e15)],p(-7e15,0))
    case('wide-domain-extend-affine-recovery',spline([p(0,0),p(1,0)],1,knots=[-1.7e308,-1.7e308,1.7e308,1.7e308]),[vertical(2)],endpoint='end')
    case('weighted-degree25-tangent-extend',weighted25,[vertical(26)],endpoint='end')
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
  const plan=s.target.kind!=='spline'?null:s.mode==='trim'?planners.trimSplineGeometry(s.target,s.boundaries,s.pick):planners.extendSplineGeometry(s.target,s.boundaries,s.endpoint);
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


def check_reverse(s,o,counts):
    source=conic['target_definition'](s['target']);cuts=[]
    for boundary in s['boundaries']:
        if boundary['kind']!='spline':
            cuts.extend(conic['ordered_cuts'](s['target'],[boundary],s['mode']));continue
        for _,point in contacts(boundary,[source],s['mode']!='extend'):
            cuts.append(conic['parameter'](source,point))
    cuts=sorted(set(cuts));expected=conic['expected_intervals'](s,cuts)
    assert len(expected)==len(o['pieces'])
    for shape,(lo,hi) in zip(o['pieces'],expected,strict=True):
        actual=shape.get('vertices');geometry=line(actual[0]['point'],actual[-1]['point']) if actual and source['kind']=='line' else shape
        a,b=conic['native_interval'](geometry,source)
        if source['kind'] in ['arc','circle','ellipse']:
            while a<lo-conic['PI']:a+=2*conic['PI'];b+=2*conic['PI']
            while a>lo+conic['PI']:a-=2*conic['PI'];b-=2*conic['PI']
            original=conic['support_as_ellipse'](source);child=conic['support_as_ellipse'](shape)
            assert child['center']==original['center'] and child['majorAxis']==original['majorAxis'] and child['ratio']==original['ratio']
            radius=dec(sum(v*v for v in conic['frame'](original)[0])).sqrt()
            for i in range(17):
                want=conic['at'](original,lo+(hi-lo)*i/16);got=conic['at'](child,a+(b-a)*i/16)
                assert all(abs(x-y)<=radius*D('1e-9') for x,y in zip(want,got));counts['coordinates']+=2
        elif source['kind']=='bulge':
            period=2*conic['PI']/abs(4*dec(math.atan(float(source['bulge']))))
            while a>lo+period/2:a-=period
            while b>hi+period/2:b-=period
            child=edges(shape)[0];radius=dec(source['squaredRadius']).sqrt()
            assert all(abs(dec(child['center'][k])-dec(source['center'][k]))<=radius*D('1e-9') for k in ['x','y'])
            assert abs(dec(child['squaredRadius']).sqrt()-radius)<=radius*D('1e-9')
            assert abs(actual[0]['bulge']-math.tan(float(hi-lo)*math.atan(float(source['bulge']))))<1e-9
        else:
            for key,t in [('start',lo),('end',hi)]:
                for axis in ['x','y']:
                    start=F(source['start'][axis]);delta=F(source['end'][axis])-start;got=geometry[key][axis]
                    assert abs(dec(got)-(dec(start)+dec(delta)*t))<=abs(dec(delta))*D('1e-9')+4*dec(math.ulp(got))
                    counts['coordinates']+=1
        assert abs(a-lo)<D('1e-9') and abs(b-hi)<D('1e-9'),('target-interval',(a,b),(lo,hi))
        if actual:
            width=s['target']['vertices'][0]['width'];got=actual[0].get('width',{'start':0,'end':0})
            for k,t in [('start',lo),('end',hi)]:
                want=max(D(0),dec(width['start'])+dec(width['end']-width['start'])*t)
                assert abs(dec(got[k])-want)<max(D(1),abs(want))*D('1e-9');counts['widths']+=1
        counts['intervals']+=1


def main():
    names=sorted(set(['src/cad.ts','src/bernstein.ts','src/analytic.ts','src/geometry.ts','src/edge-edits.ts',*[str(p.relative_to(ROOT)) for pattern in ['spline*.ts','ellipse*.ts','polyline*.ts','*contact*.ts'] for p in (ROOT/'src').glob(pattern) if not p.name.endswith('.test.ts') and not p.name.endswith('.render.ts')]]))
    hashes=lambda:{n:hashlib.sha256((ROOT/n).read_bytes()).hexdigest() for n in names}
    before=hashes();inputs=cases();run=subprocess.run([os.environ.get('CAD_NODE','node'),'--experimental-strip-types','--input-type=module','--eval',JS],cwd=ROOT,input=json.dumps(inputs),capture_output=True,text=True,check=True)
    outputs=json.loads(run.stdout);counts={'cases':0,'coordinates':0,'derivatives':0,'intervals':0,'extensions':0,'refusals':0,'widths':0};failures=[]
    for s,o in zip(inputs,outputs,strict=True):
        try:
            if s.get('error'):
                assert 'error' in o and o['unchanged'],o
                message=o['error'].lower();assert not any(text in message for text in ['do not edit splines','targets must be lines','not implemented']),o
                words={'no-contact':['no ','do not cut','does not cut'],'tangent':['tangent','constant'],'closed':['closed','open','endpoint'],'overlap':['overlap','coincident'],'precision':['precision','distinguish','chord']}[s['error']]
                assert any(word in message for word in words),o
                if s.get('gapPrecision'):
                    lo=F(math.acos((2+s['gapPrecision'])/4));hi=F(math.acos(.5));gap=hi-lo;desired=F(2*math.pi)-gap;nearest=float(desired)
                    candidates=[nearest,math.nextafter(nearest,math.inf if F(nearest)<desired else -math.inf)]
                    assert all(abs((F(2*math.pi)-F(x))-gap)/gap>F(math.sqrt(2**-52)) for x in candidates)
                elif s['error']=='precision':
                    start=F(s['target']['controlPoints'][0]['x']);delta=F(s['target']['controlPoints'][-1]['x'])-start
                    t=-start/delta;assert abs(start+F(float(t))*delta)>F(1,10)
                counts['refusals']+=1;counts['cases']+=1;continue
            assert 'error' not in o,o
            if s['target']['kind']!='spline':
                check_reverse(s,o,counts);counts['cases']+=1;continue
            if s['mode']=='trim':
                expected=[[(F(a),F(b)) for a,b in group] for group in s['expectedIntervals']] if 'expectedIntervals' in s else trim_intervals(s['target'],s['boundaries'],s['pick'])
                assert len(expected)==len(o['pieces']),(len(o['pieces']),expected,o['plan'])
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
