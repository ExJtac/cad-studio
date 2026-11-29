"""Independent endpoint arc oracle: exact Fraction fit predicates and Decimal150 geometry.
Transcendental heading/half-angle expectations use an independent Decimal Taylor series.
"""
from decimal import Decimal,localcontext
from fractions import Fraction as F
from pathlib import Path
import math,json,runpy
trig=runpy.run_path('verification/coordinator/m34-arc-incidence.py')['trig']
D=Decimal.from_float

def point(x,y):return {'x':float(x),'y':float(y)}
def basis(degrees):
 a=degrees%360
 if a%45==0:
  h=Decimal('.5').sqrt();return [(Decimal(1),Decimal(0)),(h,h),(Decimal(0),Decimal(1)),(-h,h),(Decimal(-1),Decimal(0)),(-h,-h),(Decimal(0),Decimal(-1)),(h,-h)][int(a/45)]
 return trig(degrees)
def df(q):return Decimal(q.numerator)/Decimal(q.denominator)
def facts(center,radius,start,end,signed):
 canonical=start if signed>0 else end
 x=D(canonical['x'])-center[0];y=D(canonical['y'])-center[1]
 angle=math.degrees(math.atan2(float(y),float(x)))%360
 sweep=abs(signed);co,si=trig(D(angle)+D(sweep)/2)
 feature=min(radius,2*radius*abs(trig(D(sweep)/2)[1]),2*radius*trig(D(min(sweep,360-sweep))/4)[1]**2)
 return {'center':point(*center),'radius':float(radius),'startAngle':angle,'sweepAngle':sweep,'signedSweep':signed,'logicalStart':start,'logicalEnd':end,'midpoint':point(center[0]+radius*co,center[1]+radius*si),'localFeature':float(feature)}

cases=[];refusals=[];probes=[]
transforms=[('unit',1,0,0,False),('tiny',2.**-200,0,0,False),('huge',2.**200,0,0,False),('translated',1,1e6,-2e6,False),('oblique',1,0,0,True)]
vectors=[(6,0),(0,6),(6,8),(-6,8),(-8,-6),(7,3)]
with localcontext() as ctx:
 ctx.prec=150
 for tag,scale,ox,oy,rot in transforms:
  def transform(x,y):
   if rot:x,y=.6*x-.8*y,.8*x+.6*y
   return point(ox+scale*x,oy+scale*y)
  for index,(vx,vy) in enumerate(vectors):
   start=transform(1,-2);end=transform(1+vx,-2+vy)
   xf=F(end['x'])-F(start['x']);yf=F(end['y'])-F(start['y']);qf=xf*xf+yf*yf
   x,y,q=df(xf),df(yf),df(qf);s=(D(start['x']),D(start['y']));mid=((s[0]+D(end['x']))/2,(s[1]+D(end['y']))/2)
   for ratio in [.5,.625,1,2]:
    r=math.hypot(vx,vy)*scale*ratio
    for sign in [1,-1]:
     for cw in [False,True]:
      definition={'kind':'radius','start':start,'end':end,'radius':sign*r,'clockwise':cw};identifier=f'radius_{tag}_{index}_{ratio}_{sign}_{cw}'
      remainder=4*F(r)**2-qf
      if remainder<0:refusals.append({'id':identifier,'input':definition,'reason':'exact original squared chord exceeds diameter squared'});continue
      offset=(df(remainder)/q).sqrt()/2;side=sign*(-1 if cw else 1)
      center=(mid[0]-side*y*offset,mid[1]+side*x*offset)
      minor=math.degrees(2*math.atan2(float(q.sqrt()),float(df(remainder).sqrt())))
      span=minor if sign>0 else 360-minor;signed=-span if cw else span
      cases.append({'id':identifier,'input':definition,'exactCenter':True,'expected':facts(center,D(r),start,end,signed)})
   for angle in [30,90,180,270,350,-30,-90,-180,-270,-350]:
    co,si=basis(Decimal(angle)/2);center=(mid[0]-y*co/(2*si),mid[1]+x*co/(2*si));radius=q.sqrt()/(2*abs(si))
    cases.append({'id':f'end_angle_{tag}_{index}_{angle}','input':{'kind':'end-angle','start':start,'end':end,'angle':angle},'exactCenter':False,'expected':facts(center,radius,start,end,angle)})
   for heading in [0,30,45,90,120,135,180,210,225,270,300,315]:
    u,v=basis(Decimal(heading));cross=u*y-v*x;definition={'kind':'tangent','start':start,'end':end,'direction':heading};identifier=f'tangent_{tag}_{index}_{heading}'
    if cross==0:refusals.append({'id':identifier,'input':definition,'reason':'exact cardinal/diagonal tangent collinearity'});continue
    if abs(cross)/q.sqrt()<Decimal('1e-10'):
     probes.append({'id':identifier,'input':definition,'reason':'nonzero near-collinearity from rounded transformed endpoints; classify native precision separately'});continue
    offset=q/(2*cross);center=(s[0]-v*offset,s[1]+u*offset);radius=abs(offset)
    a=(s[0]-center[0],s[1]-center[1]);b=(D(end['x'])-center[0],D(end['y'])-center[1]);turn=math.degrees(math.atan2(float(a[0]*b[1]-a[1]*b[0]),float(a[0]*b[0]+a[1]*b[1])))%360
    signed=turn if cross>0 else turn-360
    cases.append({'id':identifier,'input':definition,'exactCenter':False,'expected':facts(center,radius,start,end,signed)})
header={'schemaVersion':1,'method':__doc__,'refusals':refusals,'probes':probes}
path=Path('verification/coordinator/m35-endpoint-arc-oracles.json');path.write_text(json.dumps(header,indent=2)[:-2]+',\n  "cases": [\n'+',\n'.join('    '+json.dumps(case,separators=(',',':')) for case in cases)+'\n  ]\n}\n')
print(json.dumps({'cases':len(cases),'exactRefusals':len(refusals),'nativePrecisionProbes':len(probes)}))
