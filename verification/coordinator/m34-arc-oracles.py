"""Independent Fraction branch/radius facts with nominal Python-libm angular expectations.
All fixture data is binary64. No CAD Studio geometry is imported.
"""
from pathlib import Path
from fractions import Fraction as F
from decimal import Decimal,localcontext
from itertools import combinations,permutations
import math,json

def p(x,y):return {'x':float(x),'y':float(y)}
def fp(q):return F(q['x']),F(q['y'])
def sub(a,b):return a[0]-b[0],a[1]-b[1]
def dot(a,b):return a[0]*b[0]+a[1]*b[1]
def cross(a,b):return a[0]*b[1]-a[1]*b[0]
def sqrt(q):
 with localcontext() as c:
  c.prec=150
  return float((Decimal(q.numerator)/Decimal(q.denominator)).sqrt())
def heading(v):return math.degrees(math.atan2(float(v[1]),float(v[0])))%360

def expected(center,rsq,start,end,signed):
 radius=sqrt(rsq);c=p(*center);canonical=start if signed>0 else end
 angle=heading(sub(fp(canonical),center));sweep=abs(signed)
 mid=math.radians(angle+sweep/2)
 gap=min(sweep,360-sweep)
 feature=min(radius,2*radius*abs(math.sin(math.radians(sweep/2))),2*radius*math.sin(math.radians(gap/4))**2)
 return {'center':c,'radius':radius,'startAngle':angle,'sweepAngle':sweep,'signedSweep':signed,'logicalStart':start,'logicalEnd':end,'midpoint':p(c['x']+radius*math.cos(mid),c['y']+radius*math.sin(mid)),'localFeature':feature}

def circle3(points):
 a,b,c=map(fp,points);u=sub(b,a);v=sub(c,a);det=cross(u,v);uu=dot(u,u);vv=dot(v,v)
 off=((uu*v[1]-vv*u[1])/(2*det),(u[0]*vv-v[0]*uu)/(2*det));center=(a[0]+off[0],a[1]+off[1]);return center,dot(off,off),det

def sweep(u,v,clockwise=False):
 angle=math.degrees(math.atan2(float(cross(u,v)),float(dot(u,v))))%360
 return angle-360 if clockwise else angle

transforms=[('unit',1,0,0,False),('tiny',2.**-200,0,0,False),('huge',2.**200,0,0,False),('translated',1,1e6,-2e6,False),('oblique',1,0,0,True)]
base=[(5,0),(3,4),(0,5),(-3,4),(-5,0),(-3,-4),(0,-5),(3,-4)]
cases=[];expectedRefusals=[]
for tag,scale,ox,oy,oblique in transforms:
 def transform(point):
  x,y=point
  if oblique:x,y=.6*x-.8*y,.8*x+.6*y
  return p(ox+scale*x,oy+scale*y)
 center=transform((0,0));C=fp(center);points=[transform(q) for q in base]
 for triple in combinations(range(8),3):
  for order in permutations(triple):
   chosen=[points[i] for i in order];O,rsq,orient=circle3(chosen);u=sub(fp(chosen[0]),O);v=sub(fp(chosen[2]),O);signed=sweep(u,v,orient<0)
   cases.append({'id':f'3p_{tag}_{order}','input':{'kind':'3p','start':chosen[0],'through':chosen[1],'end':chosen[2]},'expected':expected(O,rsq,chosen[0],chosen[2],signed)})
 for i,start in enumerate(points):
  u=sub(fp(start),C);rsq=dot(u,u);radius=sqrt(rsq)
  for j,point in enumerate(base):
   if j==i:continue
   direction=transform((point[0]*3,point[1]*3));v=sub(fp(direction),C);vlength=sqrt(dot(v,v));end=p(center['x']+radius*float(v[0])/vlength,center['y']+radius*float(v[1])/vlength)
   for clockwise in [False,True]:
    signed=sweep(u,v,clockwise)
    cases.append({'id':f'center_{tag}_{i}_{j}_{clockwise}','input':{'kind':'center','center':center,'start':start,'endDirection':direction,'clockwise':clockwise},'expected':expected(C,rsq,start,end,signed)})
  for angle in [30,90,180,270,350,-30,-90,-180,-270,-350]:
   a=math.radians(angle);dx=float(u[0]);dy=float(u[1]);end=p(center['x']+dx*math.cos(a)-dy*math.sin(a),center['y']+dx*math.sin(a)+dy*math.cos(a))
   cases.append({'id':f'angle_{tag}_{i}_{angle}','input':{'kind':'angle','center':center,'start':start,'angle':angle},'expected':expected(C,rsq,start,end,angle)})
  for size in [1,5,8,10,-1,-5,-8,-10]:
   chord=size*scale;csq=F(chord)**2
   definition={'kind':'chord','center':center,'start':start,'chord':chord}
   if csq>4*rsq:
    expectedRefusals.append({'id':f'chord_infeasible_{tag}_{i}_{size}','input':definition});continue
   half=math.atan2(abs(chord),sqrt(4*rsq-csq));signed=math.degrees(2*half)
   if chord<0:signed=360-signed
   a=math.radians(signed);dx=float(u[0]);dy=float(u[1]);end=p(center['x']+dx*math.cos(a)-dy*math.sin(a),center['y']+dx*math.sin(a)+dy*math.cos(a))
   cases.append({'id':f'chord_{tag}_{i}_{size}','input':definition,'expected':expected(C,rsq,start,end,signed)})
header={'schemaVersion':1,'method':__doc__,'expectedRefusals':expectedRefusals}
path=Path('verification/coordinator/m34-arc-oracles.json');path.write_text(json.dumps(header,indent=2)[:-2]+',\n  "cases": [\n'+',\n'.join('    '+json.dumps(case,separators=(',',':')) for case in cases)+'\n  ]\n}\n')
print(json.dumps({'cases':len(cases),'exactChordRefusals':len(expectedRefusals)}))
