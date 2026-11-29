"""Independent exact implicit-conic intersections and retained Trim/Extend geometry.

Uses Fraction power polynomials/Sturm roots and original analytic ellipse frames.
Checks both ellipse operand roles and outgoing polyline width interpolation;
does not compare the application's intersection output to its own evaluator.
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
base=runpy.run_path(str(ROOT/'src/ellipse-break.numeric.py'))
add,sub,mul,scale,value,roots=[base[n] for n in ['add','sub','mul','scale','value','roots']]
dec,at,angle,atan,frame,nearest=[base[n] for n in ['dec','at','angle','atan','frame','nearest']]
PI=base['PI'];TAU=2*math.pi
def p(x,y):return {'x':x,'y':y}
def ellipse(center=None,major=None,ratio=.5,start=0.,sweep=TAU):
    return {'kind':'ellipse','center':center or p(0,0),'majorAxis':major or p(4,0),'ratio':ratio,'startParameter':start,'sweepParameter':sweep}
def line(a,b):return {'kind':'line','start':a,'end':b}
def circle(r,center=None):return {'kind':'circle','center':center or p(0,0),'radius':r}
def polyline(a,b,bulge=0,width=None):
    return {'kind':'polyline','closed':False,'vertices':[{'point':a,'bulge':bulge,**({'width':width} if width else {})},{'point':b,'bulge':2.,'width':{'start':7.,'end':9.}}]}


def edges(shape):
    if shape['kind']!='polyline':return [shape]
    out=[];v=shape['vertices'];count=len(v) if shape['closed'] else len(v)-1
    for i in range(count):
        a,b=v[i]['point'],v[(i+1)%len(v)]['point'];bulge=F(v[i]['bulge'])
        if not bulge:out.append(line(a,b));continue
        dx,dy=F(b['x'])-F(a['x']),F(b['y'])-F(a['y'])
        cx=(F(a['x'])+F(b['x']))/2-dy*(1/bulge-bulge)/4
        cy=(F(a['y'])+F(b['y']))/2+dx*(1/bulge-bulge)/4
        out.append({'kind':'bulge','center':p(cx,cy),'squaredRadius':(dx*dx+dy*dy)*(bulge+1/bulge)**2/16,'a':a,'b':b,'bulge':bulge})
    return out


def implicit(shape,axes,w):
    if shape['kind']=='line':
        a,b=shape['start'],shape['end'];dx,dy=F(b['x'])-F(a['x']),F(b['y'])-F(a['y'])
        return sub(scale(sub(axes[0],scale(w,F(a['x']))),dy),scale(sub(axes[1],scale(w,F(a['y']))),dx))
    x,y=[sub(a,scale(w,F(shape['center'][k]))) for a,k in zip(axes,['x','y'])]
    if shape['kind']=='ellipse':
        mx,my=map(F,[shape['majorAxis']['x'],shape['majorAxis']['y']]);r=F(shape['ratio']);length=mx*mx+my*my
        along=add(scale(x,mx),scale(y,my));across=sub(scale(y,mx),scale(x,my))
        return sub(add(scale(mul(along,along),r*r),mul(across,across)),scale(mul(w,w),r*r*length*length))
    squared=shape['squaredRadius'] if shape['kind']=='bulge' else F(shape['radius'])**2
    return sub(add(mul(x,x),mul(y,y)),scale(mul(w,w),squared))


def support_as_ellipse(shape):
    if shape['kind']=='ellipse':return shape
    if shape['kind'] in ['arc','circle']:
        return ellipse(shape['center'],p(shape['radius'],0),1.,shape.get('startAngle',0)*math.pi/180,shape.get('sweepAngle',360)*math.pi/180)
    raise ValueError(shape['kind'])


def direction(y,x):
    if not x:return PI/2 if y>=0 else 3*PI/2
    u=atan(abs(dec(y)/dec(x)))
    if x<0:return PI-u if y>=0 else PI+u
    return u if y>=0 else 2*PI-u


def parameter(shape,point):
    kind=shape['kind']
    if kind=='line':
        a,b=shape['start'],shape['end'];dx,dy=F(b['x'])-F(a['x']),F(b['y'])-F(a['y'])
        return dec(((point[0]-F(a['x']))*dx+(point[1]-F(a['y']))*dy)/(dx*dx+dy*dy))
    if kind=='ellipse':
        m,n=frame(shape);dx,dy=point[0]-F(shape['center']['x']),point[1]-F(shape['center']['y']);length=m[0]*m[0]+m[1]*m[1]
        c=(dx*m[0]+dy*m[1])/length;s=(dx*n[0]+dy*n[1])/(length*F(shape['ratio'])**2)
        return direction(s,c)
    cx,cy=F(shape['center']['x']),F(shape['center']['y']);u=direction(point[1]-cy,point[0]-cx)
    if kind=='bulge':
        a=shape['a'];start=direction(F(a['y'])-cy,F(a['x'])-cx);sweep=D(4)*dec(math.atan(float(shape['bulge'])))
        if sweep>0:return ((u-start)%(2*PI)+(2*PI))%(2*PI)/sweep
        return -(((start-u)%(2*PI)+(2*PI))%(2*PI))/sweep
    return u


def admitted(shape,point):
    if shape['kind']=='circle':return True
    u=parameter(shape,point);eps=D('2e-24')
    if shape['kind'] in ['line','bulge']:return -eps<=u<=1+eps
    if shape['kind']=='arc':
        start=dec(shape['startAngle'])*PI/180;sweep=dec(shape['sweepAngle'])*PI/180
        progress=(u-start+2*PI)%(2*PI)
        return progress<=sweep+eps or 2*PI-progress<=eps
    e=support_as_ellipse(shape)
    if e['sweepParameter']==TAU:return True
    start=angle(e['startParameter']);sweep=angle(e['sweepParameter']);progress=(u-start+2*PI)%(2*PI)
    return progress<=sweep+eps or 2*PI-progress<=eps


def contacts(carrier,boundary,finite=True):
    center=tuple(F(carrier['center'][k]) for k in ['x','y'])
    if carrier['kind']=='bulge':
        m=tuple(F(carrier['a'][k])-center[i] for i,k in enumerate(['x','y']));n=(-m[1],m[0])
    else:m,n=frame(carrier)
    w=[F(1),F(0),F(1)];out=[]
    for q in range(4):
        axes=[add([center[i],0,center[i]],add(scale([1,0,-1],m[i]),scale([0,2],n[i]))) for i in range(2)]
        equation=implicit(boundary,axes,w);found=roots(equation)
        if found is None:raise ValueError('coincident support')
        for t in found:
            u=D(q)*PI/2+2*atan(dec(t));point=tuple(value(a,t)/value(w,t) for a in axes)
            if u==2*PI:u=D(0)
            if not finite or admitted(boundary,point):out.append((u,point))
        m,n=n,tuple(-v for v in m)
    return out


def target_definition(target):
    if target['kind']=='polyline':return edges(target)[0]
    return target


def ordered_cuts(target,boundaries,mode):
    source=target_definition(target);out=[]
    for boundary in boundaries:
        for b in edges(boundary):
            if source['kind']==b['kind']=='ellipse' and all(source[k]==b[k] for k in ['center','majorAxis','ratio']):
                lo=max(F(source['startParameter']),F(b['startParameter']))
                hi=min(F(source['startParameter'])+F(source['sweepParameter']),F(b['startParameter'])+F(b['sweepParameter']))
                assert hi<=lo,'Positive same-frame overlap has no isolated contacts'
                continue
            if source['kind']=='ellipse':found=contacts(source,b)
            elif b['kind']=='ellipse':found=contacts(b,source,mode!='extend')
            elif source['kind']=='bulge':found=contacts(source,b)
            else:raise ValueError('This verifier selects at least one original ellipse per pair')
            for u,point in found:
                if source['kind']!='ellipse':
                    if not admitted(b,point):continue
                    u=parameter(source,point)
                out.append(u)
    out.sort();unique=[]
    for u in out:
        if not unique or abs(unique[-1]-u)>D('1e-23'):unique.append(u)
    return unique


def cases():
    out=[]
    def addcase(name,target,boundaries,pick=None,endpoint=None,error=None):
        out.append({'id':name,'target':{'id':'target','layerId':'0',**target},'boundaries':[{'id':f'b{i}','layerId':'0',**b} for i,b in enumerate(boundaries)],'mode':'extend' if endpoint else 'trim',**({'endpoint':endpoint} if endpoint else {'pick':pick}),**({'error':error} if error else {})})
    full=ellipse();upper=ellipse(sweep=math.pi);quarter=ellipse(sweep=math.pi/4)
    vertical=lambda x:line(p(x,-5),p(x,5));horizontal=lambda y:line(p(-5,y),p(5,y))
    addcase('full-line-half',full,[vertical(0)],p(4,0))
    addcase('open-line-prefix',upper,[vertical(2)],p(4,0))
    addcase('open-line-middle',upper,[vertical(2),vertical(-2)],p(0,2))
    addcase('full-circle-four',full,[circle(3)],p(4,0))
    addcase('full-ellipse-four',full,[ellipse(major=p(0,4))],p(4,0))
    addcase('displaced-ellipse',full,[ellipse(center=p(2,1),major=p(3,1),ratio=.4)],p(4,0))
    addcase('finite-circular-boundary',full,[{'kind':'arc','center':p(0,0),'radius':3,'startAngle':0,'sweepAngle':180}],p(0,2))
    addcase('finite-elliptical-boundary',full,[ellipse(major=p(0,4),sweep=math.pi)],p(-4,0))
    addcase('polyline-straight-boundary',full,[polyline(p(0,-4),p(0,4))],p(4,0))
    addcase('polyline-bulge-boundary',full,[polyline(p(-3,0),p(3,0),1.)],p(0,-2))
    addcase('shallow-original-bulge-boundary',full,[polyline(p(-1e8,1),p(1e8,1),1e-12)],p(0,2))
    addcase('finite-line-miss',upper,[line(p(0,3),p(0,4))],p(4,0),error='no-contact')
    addcase('open-tangent-contact',upper,[horizontal(2)],p(4,0))
    addcase('full-single-tangent',full,[horizontal(2)],p(4,0),error='insufficient-cuts')
    addcase('just-miss',upper,[horizontal(2+2**-40)],p(0,2),error='no-contact')
    addcase('just-secant',upper,[horizontal(2-2**-40)],p(0,2))
    addcase('finite-boundary-endpoint',upper,[line(p(0,2),p(0,3))],p(4,0))
    addcase('finite-boundary-real-gap',upper,[line(p(0,2+2**-45),p(0,3))],p(4,0),error='no-contact')
    addcase('duplicate-cut-witnesses',full,[vertical(0),line(p(0,-4),p(0,4))],p(4,0))
    addcase('coincident-full-support',full,[full],p(4,0),error='overlap')
    addcase('coincident-antipodal-support',full,[ellipse(major=p(-4,0))],p(4,0),error='overlap')
    addcase('coincident-disjoint-domains',quarter,[ellipse(start=math.pi,sweep=math.pi/4)],p(4,0),error='no-contact')
    addcase('coincident-antipodal-disjoint',quarter,[ellipse(major=p(-4,0),sweep=math.pi/4)],p(4,0),error='no-contact')
    addcase('coincident-circular-axes-disjoint',ellipse(major=p(5,0),ratio=1.,sweep=math.pi/4),[ellipse(major=p(3,4),ratio=1.,sweep=math.pi/4)],p(5,0),error='no-contact')
    addcase('coincident-endpoint-only',ellipse(sweep=math.pi/2),[ellipse(start=math.pi/2,sweep=math.pi/2)],p(4,0),error='no-contact')
    addcase('pick-on-cut',upper,[vertical(0)],p(0,2),error='on-cut')
    addcase('ellipse-extend-end',quarter,[vertical(0)],endpoint='end')
    addcase('ellipse-extend-start',ellipse(start=math.pi/4,sweep=math.pi/4),[horizontal(0)],endpoint='start')
    addcase('ellipse-extend-nearest-conic',quarter,[ellipse(major=p(0,4))],endpoint='end')
    addcase('ellipse-extend-excluded-nearest',quarter,[ellipse(major=p(0,4),sweep=math.pi)],endpoint='end')
    addcase('full-extend-refusal',full,[vertical(0)],endpoint='end',error='closed')
    addcase('line-target-secant',line(p(-6,0),p(6,0)),[full],p(0,0))
    addcase('line-target-tangent',line(p(-6,2),p(6,2)),[full],p(-5,2))
    addcase('line-target-extend-end',line(p(-6,0),p(-5,0)),[full],endpoint='end')
    addcase('line-target-extend-start',line(p(5,0),p(6,0)),[full],endpoint='start')
    width={'start':2.,'end':6.}
    addcase('wide-line-polyline-trim',polyline(p(-6,0),p(6,0),width=width),[full],p(0,0))
    addcase('wide-line-polyline-extend',polyline(p(-6,0),p(-5,0),width=width),[full],endpoint='end')
    addcase('wide-bulge-polyline-trim',polyline(p(-5,0),p(5,0),1.,width),[ellipse(major=p(6,0))],p(0,-5))
    addcase('wide-bulge-polyline-extend-end',polyline(p(-5,0),p(0,-5),math.sqrt(2)-1,width),[ellipse(major=p(6,0))],endpoint='end')
    addcase('wide-bulge-polyline-extend-start-clamp',polyline(p(0,-5),p(5,0),math.sqrt(2)-1,width),[ellipse(major=p(6,0))],endpoint='start')
    addcase('wide-bulge-mixed-duplicate-cut',polyline(p(-5,0),p(5,0),1.,width),[ellipse(center=p(4,0),major=p(3,0),ratio=1.),circle(3,p(4,0))],p(0,-5))
    addcase('circle-target-ellipse-boundary',circle(3),[full],p(3,0))
    addcase('arc-target-ellipse-boundary',{'kind':'arc','center':p(0,0),'radius':3,'startAngle':0,'sweepAngle':180},[full],p(0,3))
    addcase('arc-target-extend-ellipse',{'kind':'arc','center':p(0,0),'radius':3,'startAngle':0,'sweepAngle':10},[full],endpoint='end')
    for size in [2.**-20,2.**20]:
        addcase(f'similarity-{size}',ellipse(center=p(8*size,-3*size),major=p(0,4*size)),[line(p(3*size,-3*size),p(13*size,-3*size))],p(8*size,size))
    addcase('ellipse-native-angle-cut-alias',ellipse(major=p(1e16,0),ratio=1.),[line(p(.001,-2e16),p(.001,2e16))],p(-1e16,0),error='precision')
    addcase('ellipse-native-angle-working',ellipse(major=p(1,0),ratio=1.),[line(p(.5,-2),p(.5,2))],p(-1,0))
    addcase('ellipse-large-angle-working',ellipse(major=p(1e16,0),ratio=1.),[line(p(4e15,-2e16),p(4e15,2e16))],p(-1e16,0))
    addcase('ellipse-boundary-tiny-ordinate-line',line(p(-2e16,.001),p(2e16,.001)),[ellipse(major=p(1e16,0),ratio=1.)],p(0,.001))
    translated=ellipse(center=p(-1e16+2,0),major=p(1e16,0),ratio=1.)
    addcase('translated-world-cut-cancellation',translated,[line(p(.001,-2e16),p(.001,2e16))],p(-1e16,0),error='precision')
    addcase('translated-world-cut-working',translated,[line(p(0,-2e16),p(0,2e16))],p(-1e16,0))
    addcase('equal-axes-displaced',full,[ellipse(center=p(4,0))],p(4,0))
    addcase('tiny-distinct-line-stations',line(p(-1e16,0),p(1e16,0)),[ellipse(center=p(.001,0),major=p(.0005,0),ratio=1.),ellipse(center=p(.002,0),major=p(.0005,0),ratio=1.)],p(.00125,0))
    out[-1]['strictLineStation']=True
    short=ellipse(start=.125,sweep=.375)
    addcase('noncardinal-same-frame-endpoint-touch',short,[ellipse(start=.5,sweep=.25),vertical(3.8)],p(4,0))
    addcase('noncardinal-same-frame-overlap',short,[ellipse(start=.49,sweep=.25),vertical(3.8)],p(4,0),error='overlap')
    addcase('finite-target-rejects-outside-arc-endpoint',ellipse(center=p(0,1),start=2.5,sweep=.5),[{'kind':'arc','center':p(0,0),'radius':4,'startAngle':30,'sweepAngle':150}],p(-4,1))
    addcase('finite-arc-noncardinal-endpoint-contact',ellipse(center=p(0,1),start=.25,sweep=.5),[{'kind':'arc','center':p(0,0),'radius':4,'startAngle':30,'sweepAngle':150}],p(4,1))
    addcase('finite-arc-noncardinal-endpoint-real-gap',ellipse(center=p(0,1),start=.25,sweep=.5),[{'kind':'arc','center':p(0,0),'radius':4,'startAngle':30+2**-40,'sweepAngle':150}],p(4,1),error='no-contact')
    addcase('extend-nearest-before-unrepresentable-later-contact',ellipse(major=p(1e16,0),ratio=1.,sweep=math.pi/4),[line(p(0,-2e16),p(0,2e16)),line(p(-.001,-2e16),p(-.001,2e16))],endpoint='end')
    addcase('extend-start-before-unrepresentable-later-contact',ellipse(major=p(1e16,0),ratio=1.,sweep=math.pi/4),[line(p(0,-2e16),p(0,2e16)),line(p(-.001,-2e16),p(-.001,2e16))],endpoint='start')
    addcase('extend-unrepresentable-only-contact',ellipse(major=p(1e16,0),ratio=1.,sweep=math.pi/4),[line(p(-.001,-2e16),p(-.001,2e16))],endpoint='end',error='precision')
    addcase('extend-unrepresentable-nearest-contact',ellipse(major=p(1e16,0),ratio=1.,sweep=math.pi/4),[line(p(0,-2e16),p(0,2e16)),line(p(.001,-2e16),p(.001,2e16))],endpoint='end',error='precision')
    addcase('trim-selected-neighbors-before-unused-aliases',ellipse(major=p(1e16,0),ratio=1.),[line(p(0,-2e16),p(0,2e16)),line(p(-.001,-2e16),p(-.001,2e16))],p(1e16,0))
    return out


JS=r'''
import {readFileSync} from 'node:fs';
import {History,serializeDocument,parseDocument} from './src/cad.ts';
console.log(JSON.stringify(JSON.parse(readFileSync(0,'utf8')).map(s=>{
 const h=new History();let original;
 try {
  h.execute({type:'add-many',entities:[s.target,...s.boundaries]});original=serializeDocument(h.document);const revision=h.revision;
  const command=s.mode==='trim'?{type:'trim',targetId:'target',boundaryIds:s.boundaries.map(b=>b.id),pick:s.pick,splitId:'piece'}:{type:'extend',targetId:'target',boundaryIds:s.boundaries.map(b=>b.id),endpoint:s.endpoint};
  h.execute(command);const saved=serializeDocument(h.document),pieces=h.document.entities.filter(e=>e.id==='target'||e.id==='piece');
  if(h.revision!==revision+1)throw Error('Expected one committed edit');
  if(JSON.stringify(h.document.entities.filter(e=>e.id!=='target'&&e.id!=='piece'))!==JSON.stringify(parseDocument(original).entities.slice(1)))throw Error('Boundary changed');
  if(pieces.some((e,i)=>e.id!==(i?'piece':'target')||e.layerId!=='0'))throw Error('Identity/layer changed');
  if(JSON.stringify(parseDocument(saved))!==JSON.stringify(h.document))throw Error('Native roundtrip differs');
  h.undo();if(serializeDocument(h.document)!==original)throw Error('Undo differs');h.redo();if(serializeDocument(h.document)!==saved)throw Error('Redo differs');
  return {id:s.id,pieces};
 }catch(error){return {id:s.id,error:String(error),unchanged:serializeDocument(h.document)===original};}
})));
'''


def expected_intervals(s,cuts=None):
    target=target_definition(s['target']);cuts=ordered_cuts(s['target'],s['boundaries'],s['mode']) if cuts is None else cuts
    linear=target['kind'] in ['line','bulge'];closed=target['kind']=='circle' or target['kind']=='ellipse' and target['sweepParameter']==TAU
    e=None if linear else support_as_ellipse(target);start=D(0) if linear else angle(e['startParameter']);sweep=D(1) if linear else angle(e['sweepParameter']);end=start+sweep
    if not linear:cuts=[u+2*PI if u<start else u for u in cuts]
    if s['mode']=='extend':
        if closed:raise ValueError('closed')
        if s['endpoint']=='end':
            valid=[u for u in cuts if u>end];return [(start,min(valid))]
        if target['kind']=='bulge':
            period=2*PI/abs(D(4)*dec(math.atan(float(target['bulge']))));valid=[u-period for u in cuts if u>end]
        else:valid=[u for u in cuts if u<start] if linear else [u-2*PI for u in cuts if u>end]
        return [(max(valid),end)]
    cuts=[u for u in cuts if start<u<end] if not closed else cuts
    if not cuts or closed and len(cuts)<2:raise ValueError('no-contact')
    if linear:
        if target['kind']=='line':picked=parameter(target,tuple(F(s['pick'][k]) for k in ['x','y']))
        else:picked=parameter(target,tuple(F(s['pick'][k]) for k in ['x','y']))
    else:picked=nearest(e,s['pick'])['parameter']
    if any(abs(c-picked)<D('1e-22') for c in cuts):raise ValueError('on-cut')
    before=[u for u in cuts if u<picked];after=[u for u in cuts if u>picked]
    lo=max(before) if before else (cuts[-1]-sweep if closed else start)
    hi=min(after) if after else (cuts[0]+sweep if closed else end)
    if closed:return [(hi,lo+sweep)]
    return [(u,v) for u,v in [(start,lo),(hi,end)] if v>u]


def native_interval(shape,source):
    if source['kind']=='line':return tuple(parameter(source,tuple(F(shape[k][a]) for a in ['x','y'])) for k in ['start','end'])
    if source['kind']=='bulge':
        a,b=shape['vertices'][0]['point'],shape['vertices'][-1]['point']
        return tuple(parameter(source,tuple(F(q[k]) for k in ['x','y'])) for q in [a,b])
    e=support_as_ellipse(shape);return angle(e['startParameter']),angle(e['startParameter'])+angle(e['sweepParameter'])


def main():
    names=['src/edge-edits.ts','src/ellipse.ts','src/cad.ts','src/bernstein.ts','src/fixed-trig.ts','src/analytic.ts','src/geometry.ts','src/transform.ts','src/dxf.ts','src/dwg-reader.ts','src/polyline.ts','src/path-slice.ts','src/curve-projection.ts','src/polyline-width.ts','src/polyline-width-curve.ts','src/polyline-intersections.ts','src/polyline-trim.ts','src/polyline-extend.ts',*[str(p.relative_to(ROOT)) for p in (ROOT/'src').glob('ellipse-*.ts') if not p.name.endswith('.test.ts')]]
    hashes=lambda:{n:hashlib.sha256((ROOT/n).read_bytes()).hexdigest() for n in sorted(set(names))}
    before=hashes();inputs=cases();run=subprocess.run([os.environ.get('CAD_NODE','node'),'--experimental-strip-types','--input-type=module','--eval',JS],cwd=ROOT,input=json.dumps(inputs),capture_output=True,text=True,check=True)
    outputs=json.loads(run.stdout);failures=[];counts={'cases':0,'retainedIntervals':0,'coordinates':0,'widths':0,'refusals':0}
    for s,o in zip(inputs,outputs,strict=True):
        try:
            if s.get('error'):
                assert 'error' in o and o['unchanged'],o
                message=o['error'].lower()
                assert not any(t in message for t in ['do not edit ellipses','use a line, circle, arc or polyline as a trim','use lines, arcs, circles or polylines as boundaries']),o
                if s['error']=='overlap':assert 'overlap' in message or 'coincident' in message,o
                if s['error']=='no-contact':assert any(t in message for t in ['no ', 'do not cut', 'does not cut', 'do not intersect']) and 'coincident' not in message and 'overlap' not in message,o
                if s['error']=='insufficient-cuts':assert 'two' in message or 'distinct' in message,o
                if s['error']=='on-cut':assert 'pick' in message and 'boundar' in message,o
                if s['error']=='closed':assert 'open' in message or 'closed' in message or 'endpoint' in message,o
                if s['error']=='precision':
                    assert 'precision' in message or 'distinguish' in message,o
                    if s['target']['center']['x']==0:assert math.acos(.001/1e16)==math.pi/2 and .001!=0
                    else:
                        radius=F(s['target']['majorAxis']['x']);center=F(s['target']['center']['x']);cut=F(s['boundaries'][0]['start']['x'])
                        assert radius*radius-(cut-center)**2>0
                        assert math.ulp(float(radius))==2 and center%2==0 and cut%2!=0
                counts['refusals']+=1;counts['cases']+=1;continue
            expected=expected_intervals(s);assert 'error' not in o,o;assert len(o['pieces'])==len(expected),(o,expected)
            source=target_definition(s['target'])
            for shape,(lo,hi) in zip(o['pieces'],expected,strict=True):
                actual=shape['vertices'] if shape['kind']=='polyline' else None
                geometry=({'kind':'line','start':actual[0]['point'],'end':actual[-1]['point']} if source['kind']=='line' and actual else shape)
                a,b=native_interval(geometry,source)
                if source['kind'] not in ['line','bulge']:
                    while a<lo-PI:a+=2*PI;b+=2*PI
                    while a>lo+PI:a-=2*PI;b-=2*PI
                elif source['kind']=='bulge':
                    period=2*PI/abs(D(4)*dec(math.atan(float(source['bulge']))))
                    while a>lo+period/2:a-=period
                    while b>hi+period/2:b-=period
                assert abs(a-lo)<D('2e-10') and abs(b-hi)<D('2e-10'),('interval',(a,b),(lo,hi))
                if source['kind'] in ['ellipse','circle','arc']:
                    original=support_as_ellipse(source);child=support_as_ellipse(shape)
                    assert child['center']==original['center'] and child['majorAxis']==original['majorAxis'] and child['ratio']==original['ratio']
                    radius=dec(sum(v*v for v in frame(original)[0])).sqrt()
                    for i in range(17):
                        u=lo+(hi-lo)*i/16;v=a+(b-a)*i/16
                        for x,y in zip(at(original,u),at(child,v)):
                            assert abs(x-y)<=radius*D('5e-10');counts['coordinates']+=1
                if source['kind']=='line':
                    for key,t in [('start',lo),('end',hi)]:
                        for axis in ['x','y']:
                            origin=F(source['start'][axis]);delta=F(source['end'][axis])-origin
                            want=dec(origin)+dec(delta)*t;got=geometry[key][axis]
                            allowance=(D(0) if s.get('strictLineStation') else abs(dec(delta))*D('2e-10'))+4*dec(math.ulp(got))
                            assert abs(dec(got)-want)<=allowance,('line-locus',axis,got,want)
                            counts['coordinates']+=1
                if actual:
                    old=s['target']['vertices'][0].get('width')
                    if old:
                        got=actual[0].get('width',{'start':0,'end':0})
                        for k,t in [('start',lo),('end',hi)]:
                            want=max(D(0),dec(old['start'])+(dec(old['end'])-dec(old['start']))*t)
                            assert abs(dec(got[k])-want)<max(D(1),abs(want))*D('1e-10'),('width',got,k,want);counts['widths']+=1
                    if source['kind']=='bulge':
                        want=math.tan(float(hi-lo)*math.atan(float(source['bulge'])))
                        assert abs(actual[0]['bulge']-want)<1e-10
                        child=edges(shape)[0];radius=dec(source['squaredRadius']).sqrt()
                        assert all(abs(dec(child['center'][k])-dec(source['center'][k]))<=radius*D('1e-10') for k in ['x','y'])
                        assert abs(dec(child['squaredRadius']).sqrt()-radius)<=radius*D('1e-10')
                counts['retainedIntervals']+=1
            counts['cases']+=1
        except Exception as error:failures.append({'id':s['id'],'error':repr(error)})
    stable=before==hashes();print(json.dumps({'cases':len(inputs),'passed':counts,'sourceStable':stable,'sourceFiles':before,'failures':failures},indent=2));return bool(failures) or not stable


if __name__=='__main__':
    with localcontext() as ctx:
        ctx.prec=100
        raise SystemExit(main())
