"""Independent analytic ellipse nearest-station and retained-interval oracle.

Exact binary64 major-axis/ratio values define the analytic support. Rational
half-angle charts are differentiated in the power basis and isolated by the
independent Fraction/Sturm verifier, not production Bernstein certificates.
Decimal trigonometry checks original parameter intervals and retained curves.
"""
from decimal import Decimal as D, getcontext, localcontext
from fractions import Fraction as F
from pathlib import Path
import hashlib
import json
import math
import os
import runpy
import subprocess

ROOT = Path(__file__).resolve().parents[1]
poly = runpy.run_path(str(ROOT/'src/spline-break.numeric.py'))
add, sub, mul, scale, derivative, value, roots = [poly[n] for n in ['add','sub','multiply','scale','derivative','value','roots']]
PI = D('3.1415926535897932384626433832795028841971693993751058209749445923078164062862089986280348253421170679')
TAU = 2*math.pi


def dec(x):
    f = F(x)
    return D(f.numerator)/D(f.denominator)


def point(x,y): return {'x':x,'y':y}


def angle(x):
    # Match native exact cardinal tokens without replacing arbitrary angles.
    for i in range(-8,17):
        if x == i*(math.pi/2): return D(i)*PI/2
    return dec(x)


def atan(x):
    if x > D('.4'): return PI/4+atan((x-1)/(x+1))
    term=x; total=x; n=1
    while abs(term) > D(1).scaleb(10-getcontext().prec):
        term *= -x*x; n += 2; total += term/n
    return total


def trig(u):
    u %= 2*PI
    if u > PI: u -= 2*PI
    s=u;c=D(1);st=u;ct=D(1);n=1
    while max(abs(st),abs(ct)) > D(1).scaleb(10-getcontext().prec):
        st *= -u*u/((2*n)*(2*n+1));ct *= -u*u/((2*n-1)*(2*n))
        s += st;c += ct;n += 1
    return c,s


def frame(e):
    m=tuple(F(e['majorAxis'][k]) for k in ['x','y']);r=F(e['ratio'])
    return m,(-m[1]*r,m[0]*r)


def at(e,u,order=0):
    c,s=trig(u);m,n=frame(e)
    a,b=(c,s) if order==0 else (-s,c) if order==1 else (-c,-s)
    return tuple((dec(e['center'][k]) if order==0 else D(0))+dec(m[i])*a+dec(n[i])*b for i,k in enumerate(['x','y']))


def nearest(e,pick):
    m,n=frame(e);center=tuple(F(e['center'][k]) for k in ['x','y'])
    start=angle(e['startParameter']);end=start+angle(e['sweepParameter']);full=e['sweepParameter']==TAU
    candidates=[];root_count=0
    def append(u,p):
        if full: u %= 2*PI
        distance=sum((p[i]-F(pick[k]))**2 for i,k in enumerate(['x','y']))
        candidates.append((distance,u,p))
    for q in range(4):
        axes=[add([center[i],0,center[i]],add(scale([1,0,-1],m[i]),scale([0,2],n[i]))) for i in range(2)]
        w=[F(1),F(0),F(1)];stationary=[F(0)]
        for a,k in zip(axes,['x','y']):
            stationary=add(stationary,mul(sub(a,scale(w,F(pick[k]))),sub(mul(derivative(a),w),mul(a,derivative(w)))))
        found=roots(stationary)
        if found is None: found=[F(i,8) for i in range(1,8)]
        root_count+=len(found)
        for t in set([F(0),F(1),*found]):
            u=D(q)*PI/2+2*atan(dec(t))
            if abs(u-2*PI)<D('1e-80'):u=D(0)
            if not full:
                while u < start: u += 2*PI
                if u > end: continue
            append(u,tuple(value(a,t)/value(w,t) for a in axes))
        m,n=n,tuple(-v for v in m)
    for u in [start,end]: append(u,tuple(F(v) for v in at(e,u)))
    candidates.sort(key=lambda c:c[0]);best=candidates[0]
    size=sum(v*v for v in frame(e)[0]);tie=size/F(10**55)
    tied=[c for c in candidates if abs(c[0]-best[0])<tie]
    ambiguous=any(min(abs(c[1]-best[1]),abs(abs(c[1]-best[1])-2*PI))>D('1e-24') for c in tied)
    return {'parameter':best[1],'point':best[2],'ambiguous':ambiguous,'roots':root_count}


def cases():
    out=[]
    def addcase(name,first,second=None,center=None,major=None,ratio=.5,start=0.,sweep=TAU,**flags):
        e={'kind':'ellipse','id':'source','layerId':'0','center':center or point(0,0),'majorAxis':major or point(4,0),'ratio':ratio,'startParameter':start,'sweepParameter':sweep}
        out.append({'id':name,'ellipse':e,'first':first,**({'second':second} if second is not None else {}),**flags})
    for size in [2.**-20,1.,2.**20]:
        for rotation in [False,True]:
            def p(x,y):return point(((-y if rotation else x)+8)*size,((x if rotation else y)-3)*size)
            addcase(f'normal-{size}-{rotation}',p(2.7,2.4),p(-2.7,-2.4),center=p(0,0),major=point(0 if rotation else 4*size,4*size if rotation else 0))
    addcase('open-normal-split',point(2.7,2.4),sweep=math.pi)
    addcase('same-normal-two-picks',point(6,4.5),point(8,7.5),major=point(5,0),sweep=math.pi/2,sameNormal=True)
    addcase('open-reversed-cuts',point(-2.7,2.4),point(2.7,2.4),sweep=math.pi)
    addcase('open-start-noop',point(5,-1),sweep=math.pi/2)
    addcase('open-end-noop',point(-1,3),sweep=math.pi/2)
    addcase('open-remove-prefix',point(5,-1),point(2.7,2.4),sweep=math.pi/2)
    addcase('open-remove-all',point(5,-1),point(-1,3),sweep=math.pi/2)
    addcase('open-seam-crossing',point(2.7,-2.4),point(2.7,2.4),start=1.5*math.pi,sweep=math.pi)
    addcase('finite-center-unique',point(0,0),sweep=math.pi)
    addcase('finite-endpoint-tie',point(0,-4),sweep=math.pi)
    addcase('finite-three-minima',point(0,-3),sweep=math.pi)
    addcase('finite-excluded-global-minimum',point(0,-4),sweep=math.pi/2)
    addcase('arbitrary-native-endpoints',point(3,2),point(-2,-3),start=.37,sweep=4.8)
    addcase('full-cardinal-wrap',point(0,3),point(5,0))
    addcase('full-cardinal-forward',point(5,0),point(0,3))
    addcase('full-center-ambiguity',point(0,0),point(5,0))
    addcase('medial-axis-ambiguity',point(2.5,0),point(5,0))
    addcase('evolute-cusp-unique',point(3,0),point(0,3))
    addcase('near-medial-unique',point(2.5,.001),point(5,0))
    addcase('circle-center-continuum',point(0,0),point(5,0),ratio=1.)
    addcase('circle-open-center-continuum',point(0,0),sweep=math.pi/2,ratio=1.)
    addcase('full-single-point-refusal',point(0,3),closedPoint=True)
    addcase('full-same-station-refusal',point(0,3),point(0,5),sameStation=True)
    addcase('eccentric',point(2,2),point(-2,-2),ratio=1e-6)
    addcase('rotated-noncardinal',point(2,4),point(-2,-4),major=point(3,4),ratio=.3)
    addcase('translated-representable',point(1e6+128,256),point(1e6-128,-256),center=point(1e6,0),major=point(1024,0))
    addcase('translated-cardinal-half',point(1e12+2048,0),point(1e12-2048,0),center=point(1e12,0),major=point(1024,0))
    addcase('native-angle-alias',point(0,1e16),point(.001,1e16),major=point(1e16,0),ratio=1.,angleAlias=True)
    addcase('native-angle-control',point(0,1),point(.001,1),major=point(1,0),ratio=1.)
    for size in [1e-80,1e80]:
        addcase(f'wide-scale-{size}',point(5*size,0),point(0,3*size),major=point(4*size,0))
    addcase('tiny-angle-open',point(1e100,.25),point(1e100,.75),major=point(1e100,0),ratio=1.,sweep=1e-100,radialTiny=True)
    addcase('tiny-angle-full-short',point(1e100,.75),point(1e100,.25),major=point(1e100,0),ratio=1.,radialTiny=True)
    addcase('tiny-angle-full-near-turn',point(1e100,.25),point(1e100,.75),major=point(1e100,0),ratio=1.,radialTiny=True,sweepAlias=True)
    return out


JS = r'''
import {readFileSync} from 'node:fs';
import {History,serializeDocument,parseDocument} from './src/cad.ts';
import {breakGeometry} from './src/break.ts';
const inputs=JSON.parse(readFileSync(0,'utf8'));
console.log(JSON.stringify(inputs.map(s=>{
 const h=new History();let allocated=0;let original;
 try {
  h.execute({type:'add',entity:s.ellipse});original=serializeDocument(h.document);const revision=h.revision;
  const plan=breakGeometry(s.ellipse,s.first,s.second);
  const result=h.breakEntity('source',s.first,s.second,()=>`piece-${++allocated}`);
  const saved=serializeDocument(h.document),pieces=h.document.entities;
  if(result.changed) {h.undo();if(serializeDocument(h.document)!==original)throw new Error('Undo differs');h.redo();if(serializeDocument(h.document)!==saved)throw new Error('Redo differs');}
  if(JSON.stringify(parseDocument(saved))!==JSON.stringify(h.document))throw new Error('Native roundtrip differs');
  if(h.revision!==revision+(result.changed?1:0))throw new Error('Unexpected revision');
  if(pieces.some((p,i)=>p.id!==(i?`piece-${i}`:'source')||p.layerId!=='0'))throw new Error('Identity/layer differs');
  return {id:s.id,result,pieces,allocated,intervals:plan.intervals,unchanged:saved===original};
 }catch(error){return {id:s.id,error:String(error),allocated,unchanged:original===serializeDocument(h.document)};}
})));
'''

TRIG_JS = r'''
import {readFileSync} from 'node:fs';
import {lattice} from './src/analytic.ts';
import {enclosedSinCos,enclosedQuarterAngle,trigScale} from './src/fixed-trig.ts';
const input=JSON.parse(readFileSync(0,'utf8'));
console.log(JSON.stringify({scale:String(trigScale),sinCos:input.angles.map(x=>enclosedSinCos(lattice(x),lattice(1))),angles:input.ratios.map(([n,d,q])=>enclosedQuarterAngle(BigInt(n),BigInt(d),q))},(_,v)=>typeof v==='bigint'?String(v):v));
'''


def check_trig():
    global PI
    angles=[0.,.1,math.pi/2,math.pi,6.28,TAU,1e-320,1e-100,1e-20]
    ratios=[(n,d,q) for q in range(4) for n,d in [(0,1),(1,8),(1,2),(2,3),(1,1),(1,2**1074)]]
    run=subprocess.run([os.environ.get('CAD_NODE','node'),'--experimental-strip-types','--input-type=module','--eval',TRIG_JS],cwd=ROOT,input=json.dumps({'angles':angles,'ratios':[[str(n),str(d),q] for n,d,q in ratios]}),capture_output=True,text=True,check=True)
    actual=json.loads(run.stdout);old_pi=PI;checked=0
    with localcontext() as ctx:
        ctx.prec=420
        # Independent Chudnovsky series, distinct from the production Machin enclosure.
        m,l,x,k=1,13591409,1,6;total=D(l)
        for i in range(1,33):
            m=m*(k*k*k-16*k)//(i*i*i);l+=545140134;x*=-262537412640768000;k+=12;total+=D(m*l)/x
        PI=426880*D(10005).sqrt()/total;unit=D(actual['scale'])
        def enclosed(bounds,want):
            nonlocal checked
            lo,hi=[D(v)/unit for v in bounds]
            assert lo-D('1e-405')<=want<=hi+D('1e-405'),('trig-enclosure',bounds,str(want))
            checked+=1
        try:
            for x,result in zip(angles,actual['sinCos'],strict=True):
                c,s=trig(dec(x));enclosed(result['cos'],c);enclosed(result['sin'],s)
            for (n,d,q),result in zip(ratios,actual['angles'],strict=True):enclosed(result,D(q)*PI/2+2*atan(D(n)/d))
        finally: PI=old_pi
    return checked


def main():
    names=['src/ellipse.ts','src/break.ts','src/cad.ts','src/analytic.ts','src/bernstein.ts',*[str(p.relative_to(ROOT)) for p in (ROOT/'src').glob('fixed-trig.ts')],*[str(p.relative_to(ROOT)) for p in (ROOT/'src').glob('ellipse-*projection*.ts')],*[str(p.relative_to(ROOT)) for p in (ROOT/'src').glob('ellipse-break.ts')]]
    hashes=lambda:{n:hashlib.sha256((ROOT/n).read_bytes()).hexdigest() for n in names}
    before=hashes();trig_enclosures=check_trig();inputs=cases()
    run=subprocess.run([os.environ.get('CAD_NODE','node'),'--experimental-strip-types','--input-type=module','--eval',JS],cwd=ROOT,input=json.dumps(inputs),capture_output=True,text=True,check=True)
    outputs=json.loads(run.stdout);failures=[];counts={'cases':0,'projectionCoordinates':0,'sliceCoordinates':0,'sliceJets':0,'stationaryRoots':0,'ambiguities':0,'precisionRefusals':0,'closedRefusals':0,'noOps':0}
    for sample,output in zip(inputs,outputs,strict=True):
        try:
            e=sample['ellipse'];picks=[sample['first']]+([sample['second']] if 'second' in sample else [])
            if sample.get('radialTiny'):
                radius=dec(e['majorAxis']['x']);expected=[]
                for p in picks:
                    x,y=dec(p['x']),dec(p['y']);length=(x*x+y*y).sqrt()
                    expected.append({'parameter':atan(y/x),'point':(F(radius*x/length),F(radius*y/length)),'ambiguous':False,'roots':0})
            else: expected=[nearest(e,p) for p in picks]
            counts['stationaryRoots']+=sum(x['roots'] for x in expected)
            if sample.get('angleAlias'):
                # Distinct radial directions differ by <half a native-angle ULP.
                assert picks[0]['x']!=picks[1]['x'] and math.atan2(picks[0]['y'],picks[0]['x'])==math.atan2(picks[1]['y'],picks[1]['x'])
                assert 'error' in output and any(w in output['error'].lower() for w in ['precision','distinguish','station']),output
                assert output['unchanged'] and output['allocated']==0;counts['precisionRefusals']+=1
            elif sample.get('sweepAlias'):
                delta=expected[1]['parameter']-expected[0]['parameter']
                assert delta>0 and float(angle(TAU)-delta)==TAU
                assert 'error' in output and 'precision' in output['error'].lower(),output
                assert output['unchanged'] and output['allocated']==0;counts['precisionRefusals']+=1
            elif sample.get('closedPoint') or sample.get('sameStation'):
                words=['open','closed'] if sample.get('closedPoint') else ['distinct','different']
                assert 'error' in output and any(w in output['error'].lower() for w in words),output
                assert output['unchanged'] and output['allocated']==0,output;counts['closedRefusals']+=1
            elif any(x['ambiguous'] for x in expected):
                assert 'error' in output and any(w in output['error'].lower() for w in ['ambiguous','equally near']),output
                assert output['unchanged'] and output['allocated']==0;counts['ambiguities']+=1
            else:
                assert 'error' not in output,output
                extent=dec(sum(v*v for v in frame(e)[0])).sqrt()
                for want,got in zip(expected,output['result']['projectedPoints'],strict=True):
                    for i,k in enumerate(['x','y']):
                        local=D(1) if sample.get('radialTiny') and k=='y' else extent
                        assert abs(dec(got[k])-dec(want['point'][i]))<=local*D('2e-11')+dec(math.ulp(got[k]))*4,('projection',want,got)
                        counts['projectionCoordinates']+=1
                start=angle(e['startParameter']);end=start+angle(e['sweepParameter']);a=expected[0]['parameter'];b=expected[-1]['parameter']
                if sample.get('sameNormal'):
                    assert abs(a-b)<D('1e-25')
                    for pick in picks:
                        assert F(pick['x']-4)*F(3,2)==F(pick['y']-1.5)
                    b=a
                if e['sweepParameter']==TAU: intervals=[(b,a if a>b else a+2*PI)]
                else:
                    lo,hi=sorted([a,b]);intervals=[(start,lo),(hi,end)];intervals=[(u,v) for u,v in intervals if v>u]
                assert len(output['pieces'])==len(intervals),(output,intervals)
                assert len(output['intervals'])==len(intervals)
                for piece,mapping,(lo,hi) in zip(output['pieces'],output['intervals'],intervals,strict=True):
                    assert piece['kind']=='ellipse' and all(piece[k]==e[k] for k in ['center','majorAxis','ratio'])
                    actual_start=angle(piece['startParameter']);actual_sweep=angle(piece['sweepParameter'])
                    while actual_start<lo-PI:actual_start+=2*PI
                    parameter_budget=(hi-lo)*D('2e-11')+dec(math.ulp(float(lo)))*4
                    sweep_budget=(hi-lo)*D('2e-11')+dec(math.ulp(float(hi-lo)))*4
                    assert abs(actual_start-lo)<=parameter_budget and abs(actual_sweep-(hi-lo))<=sweep_budget,('interval',piece,(lo,hi))
                    mapped_source=[angle(x) for x in mapping['source']]
                    assert abs(mapped_source[0]-lo)<=parameter_budget and abs(mapped_source[1]-hi)<=sweep_budget+dec(math.ulp(float(hi)))*4,('correspondence',mapping,(lo,hi))
                    assert mapping['output']==[piece['startParameter'],piece['startParameter']+piece['sweepParameter']]
                    for i in range(17):
                        want_u=lo+(hi-lo)*i/16;got_u=actual_start+actual_sweep*i/16
                        for order in range(3):
                            for axis,(got,want) in enumerate(zip(at(piece,got_u,order),at(e,want_u,order))):
                                local=D(1) if sample.get('radialTiny') and axis==1 and order==0 else extent
                                assert abs(got-want)<=local*D('5e-11')+D('1e-85'),('slice',i,order,got,want)
                                counts['sliceCoordinates' if order==0 else 'sliceJets']+=1
                if not output['result']['changed']:assert output['unchanged'];counts['noOps']+=1
            counts['cases']+=1
        except Exception as error:failures.append({'id':sample['id'],'error':repr(error)})
    stable=before==hashes();print(json.dumps({'cases':len(inputs),'passed':counts,'trigEnclosures':trig_enclosures,'sourceStable':stable,'sourceFiles':before,'failures':failures},indent=2));return bool(failures) or not stable


if __name__=='__main__':
    with localcontext() as ctx:
        ctx.prec=100
        raise SystemExit(main())
