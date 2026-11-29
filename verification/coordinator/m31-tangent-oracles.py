"""Independent Decimal oracle for M31. No application geometry imports.
Inputs are exact binary64 values converted with Decimal.from_float; 300 decimal
places retain guard precision for this corpus. Candidate ranking is independent
of producer construction. Exact degeneracies have separate explicit controls.
"""
from decimal import Decimal as D, getcontext
import json
from pathlib import Path
getcontext().prec = 300

def dec(x): return D.from_float(float(x))
def pt(p): return (dec(p['x']), dec(p['y']))
def add(a,b): return (a[0]+b[0],a[1]+b[1])
def sub(a,b): return (a[0]-b[0],a[1]-b[1])
def mul(a,k): return (a[0]*k,a[1]*k)
def dot(a,b): return a[0]*b[0]+a[1]*b[1]
def norm(a): return dot(a,a).sqrt()
def xy(a): return {'x':float(a[0]),'y':float(a[1])}
def point(x,y): return {'x':float(x),'y':float(y)}
def line(a,b): return {'kind':'line','start':point(*a),'end':point(*b)}
def circle(o,s): return {'kind':'circle','center':point(*o),'radius':float(s)}

def loci(source,r):
    if source['kind']=='line':
        a=pt(source['start']); v=sub(pt(source['end']),a); length=norm(v)
        n=(-v[1]/length,v[0]/length)
        return [{'kind':'line','normal':n,'offset':dot(n,a)+sign*r,'sign':sign} for sign in [-1,1]]
    s=dec(source['radius']); o=pt(source['center'])
    result=[{'kind':'circle','origin':o,'radius':s+r,'sign':D(1)}]
    if s!=r: result.append({'kind':'circle','origin':o,'radius':abs(s-r),'sign':D(1) if s>r else D(-1)})
    return result

def intersections(a,b):
    if a['kind']=='line' and b['kind']=='line':
        n=a['normal']; m=b['normal']; det=n[0]*m[1]-n[1]*m[0]
        if not det: return []
        return [((a['offset']*m[1]-n[1]*b['offset'])/det,(n[0]*b['offset']-a['offset']*m[0])/det)]
    if a['kind']=='circle' and b['kind']=='line': return intersections(b,a)
    if a['kind']=='line':
        n=a['normal']; o=b['origin']; q=b['radius']; height=dot(n,o)-a['offset']
        h2=q*q-height*height
        if h2<0: return []
        base=sub(o,mul(n,height)); v=(-n[1],n[0]); h=h2.sqrt()
        return [base] if h==0 else [add(base,mul(v,h)),sub(base,mul(v,h))]
    o=a['origin']; delta=sub(b['origin'],o); d=norm(delta)
    if not d: return []
    q=a['radius']; t=b['radius']; along=(d*d+q*q-t*t)/(2*d); h2=q*q-along*along
    if h2<0: return []
    v=mul(delta,1/d); base=add(o,mul(v,along)); perp=(-v[1],v[0]); h=h2.sqrt()
    return [base] if not h else [add(base,mul(perp,h)),sub(base,mul(perp,h))]

def contact(source,locus,center,r):
    if source['kind']=='line': return sub(center,mul(locus['normal'],locus['sign']*r))
    o=pt(source['center']); return add(o,mul(sub(center,o),locus['sign']*dec(source['radius'])/locus['radius']))

def candidates(first,second,r,picks=None):
    out=[]
    for a in loci(first,r):
      for b in loci(second,r):
        for c in intersections(a,b):
          contacts=[contact(first,a,c,r),contact(second,b,c,r)]
          out.append({'center':c,'contacts':contacts,'locus':'isolated'})
    if picks is not None and first['kind']==second['kind']=='line':
      a=pt(first['start']); v=sub(pt(first['end']),a); b=pt(second['start']); w=sub(pt(second['end']),b)
      cross=lambda x,y:x[0]*y[1]-x[1]*y[0]
      if cross(v,w)==0 and cross(sub(b,a),v)**2==4*r*r*dot(v,v):
        midpoint=mul(add(a,b),D('.5'))
        c=add(midpoint,mul(v,dot(sub(add(*picks),mul(midpoint,2)),v)/(2*dot(v,v))))
        contacts=[]
        for s in [first,second]:
          start=pt(s['start']); direction=sub(pt(s['end']),start)
          contacts.append(add(start,mul(direction,dot(sub(c,start),direction)/dot(direction,direction))))
        out.append({'center':c,'contacts':contacts,'locus':'parallel'})
    if picks is not None and first['kind']==second['kind']=='circle' and first['center']==second['center'] and first['radius']!=second['radius']:
      for a in loci(first,r):
       for b in loci(second,r):
        if a['radius']!=b['radius']: continue
        o=a['origin']; weighted=add(mul(sub(picks[0],o),a['sign']*dec(first['radius'])),mul(sub(picks[1],o),b['sign']*dec(second['radius'])))
        length=norm(weighted)
        if not length: continue
        c=add(o,mul(weighted,a['radius']/length))
        out.append({'center':c,'contacts':[contact(first,a,c,r),contact(second,b,c,r)],'locus':'concentric'})
    return out

def solved_case(name,first,second,r,picks):
    picks=[point(*p) if not isinstance(p,dict) else p for p in picks]
    found=candidates(first,second,dec(r),list(map(pt,picks)))
    assert found,name
    def score(c):return sum(dot(sub(t,pt(p)),sub(t,pt(p))) for t,p in zip(c['contacts'],picks))
    found.sort(key=score)
    c=found[0]
    return {'id':name,'first':{'source':first,'pick':picks[0]},'second':{'source':second,'pick':picks[1]},'radius':float(r),'expected':{'center':xy(c['center']),'contacts':list(map(xy,c['contacts'])),'locus':c['locus']},'oracleCandidateCount':len(found)}

pairs=[
 ('perpendicular',line((-20,0),(20,0)),line((0,-20),(0,20)),2),
 ('oblique',line((-20,0),(20,0)),line((-15,-20),(15,20)),2),
 ('line-circle-double',line((-20,0),(20,0)),circle((0,5),1),2),
 ('line-circle-branches',line((-20,0),(20,0)),circle((0,5),2),4),
 ('line-circle-equal-radius',line((-20,0),(20,0)),circle((0,1),2),2),
 ('circle-circle-seven',circle((-3,0),1),circle((3,0),1),4),
 ('circle-circle-unequal',circle((0,0),5),circle((10,0),2),4),
]
cases=[]
for name,first,second,r in pairs:
 for i,c in enumerate(candidates(first,second,dec(r))):
  cases.append(solved_case(name+'-'+str(i),first,second,r,list(map(xy,c['contacts']))))
for name,a,b,r,picks in [
 ('parallel',line((-10,0),(10,0)),line((-10,4),(10,4)),2,[(2,0),(8,4)]),
 ('parallel-off-support',line((-10,0),(10,0)),line((-10,4),(10,4)),2,[(-6,1),(2,8)]),
 ('concentric-internal',circle((0,0),1),circle((0,0),3),2,[(-1,0),(3,0)]),
 ('concentric-between',circle((0,0),1),circle((0,0),5),2,[(0,1),(0,5)]),
 ('concentric-off-support',circle((0,0),1),circle((0,0),5),2,[(2,1),(-1,2)]),
]:cases.append(solved_case(name,a,b,r,picks))
base=list(cases)
for scale,offset,label in [(0.125,1e6,'small-translated'),(1024,1e9,'large-translated'),(2.0**200,0,'large-binary'),(2.0**-200,0,'small-binary')]:
 def transform(p):return point(offset+p['x']*scale,-offset+p['y']*scale)
 def shape(s):return {'kind':'line','start':transform(s['start']),'end':transform(s['end'])} if s['kind']=='line' else {'kind':'circle','center':transform(s['center']),'radius':s['radius']*scale}
 for c in base:
  cases.append(solved_case(c['id']+'-'+label,shape(c['first']['source']),shape(c['second']['source']),c['radius']*scale,[transform(c['first']['pick']),transform(c['second']['pick'])]))
result={'schemaVersion':1,'oracle':'Decimal300 from exact binary64 inputs; independent locus enumeration/contact-distance ranking; no app imports','cases':cases,'degeneracies':[
 {'id':'parallel-gap-no-solution','first':line((0,0),(10,0)),'second':line((0,5),(10,5)),'radius':2,'expected':'no_solution'},
 {'id':'concentric-tie','first':circle((0,0),1),'second':circle((0,0),3),'radius':2,'picks':[point(0,0),point(0,0)],'expected':'ambiguous'},
 {'id':'perpendicular-tie','first':line((-10,0),(10,0)),'second':line((0,-10),(0,10)),'radius':2,'picks':[point(0,0),point(0,0)],'expected':'ambiguous'},
]}
output=Path(__file__).with_suffix('.json');output.write_text(json.dumps(result,indent=2)+'\n')
print(json.dumps({'cases':len(cases),'degeneracies':len(result['degeneracies']),'output':str(output)}))

# Near-parallel branches: rounded far centers lose local placement fidelity,
# while near centers remain representable even when a losing branch is not.
a=line((-10,0),(10,0));b=line((-10,-1e-8),(10,1e-8));r=D(1)
shallow=[]
for i,c in enumerate(candidates(a,b,r)):
 case=solved_case('shallow-'+str(i),a,b,1,list(map(xy,c['contacts'])))
 errors=[abs(dec(float(x))-x)/r for x in c['center']]
 case['idealCenterDecimal']=[str(x) for x in c['center']]
 case['centerRoundingErrorOverRadius']=[str(e) for e in errors]
 case['expectedAdmission']='accepted' if max(errors)<=D(2)**-27 else 'precision_refusal'
 shallow.append(case)
Path(__file__).with_name('m31-shallow-oracles.json').write_text(json.dumps(shallow,indent=2)+'\n')
