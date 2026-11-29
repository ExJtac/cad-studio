"""Independent authored-path continuation corpus.
LINE/POLYLINE terminal tangents use exact Fraction coordinate/bulge algebra.
ARC terminals use Decimal120 trigonometry of stored degrees; expectations are
independent approximations, not bit-identical production trigonometric facts.
Continuation centers use exact endpoint/tangent rational circle equations.
"""
from decimal import Decimal,localcontext
from fractions import Fraction as F
from pathlib import Path
import math,json,runpy
trig=runpy.run_path('verification/coordinator/m34-arc-incidence.py')['trig']
D=Decimal.from_float
pt=lambda x,y:{'x':float(x),'y':float(y)}
def fracpt(p):return F(p['x']),F(p['y'])
def dec(q):return Decimal(q.numerator)/Decimal(q.denominator)
def length(v):return (dec(v[0])**2+dec(v[1])**2).sqrt()
sources=[];cases=[]
transforms=[('unit',1.,0.,0.),('small',2.**-200,0.,0.),('large',2.**200,0.,0.),('translated',1.,1e6,-2e6)]
with localcontext() as ctx:
 ctx.prec=120
 for tag,scale,ox,oy in transforms:
  def tx(x,y):return pt(ox+x*scale,oy+y*scale)
  for vi,(vx,vy) in enumerate([(5,0),(0,5),(3,4),(-7,3)]):
   start,end=tx(1,-2),tx(1+vx,-2+vy);a,b=fracpt(start),fracpt(end);v=(b[0]-a[0],b[1]-a[1])
   sources.append({'id':f'line_{tag}_{vi}','shape':{'kind':'line','start':start,'end':end},'clockwise':False,'terminal':end,'vector':v,'method':'exact-dyadic'})
   for bulge in [.25,.5,1,2,-.25,-.5,-1,-2]:
    q=F(bulge);u=((1-q*q)*v[0]-2*q*v[1],(1-q*q)*v[1]+2*q*v[0]);den=1+q*q;u=(u[0]/den,u[1]/den)
    sources.append({'id':f'polyline_{tag}_{vi}_{bulge}','shape':{'kind':'polyline','closed':False,'vertices':[{'point':start,'bulge':bulge},{'point':end,'bulge':.75}]},'clockwise':False,'terminal':end,'vector':u,'method':'exact-dyadic-bulge'})
  for angle,sweep in [(0,90),(90,270),(180,180),(270,90),(30,120),(45,270),(350,30)]:
   for cw in [False,True]:
    center=tx(1,-2);radius=5*scale;theta=Decimal(angle if cw else angle+sweep);co,si=trig(theta)
    if theta%90==0:co,si=[(Decimal(1),Decimal(0)),(Decimal(0),Decimal(1)),(Decimal(-1),Decimal(0)),(Decimal(0),Decimal(-1))][int(theta%360/90)]
    terminal=pt(D(center['x'])+D(radius)*co,D(center['y'])+D(radius)*si);sign=-1 if cw else 1
    vector=(F(float(-sign*si*D(radius))),F(float(sign*co*D(radius))))
    sources.append({'id':f'arc_{tag}_{angle}_{sweep}_{cw}','shape':{'kind':'arc','center':center,'radius':radius,'startAngle':angle,'sweepAngle':sweep},'clockwise':cw,'terminal':terminal,'vector':vector,'method':'independent-decimal-stored-angle'})
 for source in sources:
  s=fracpt(source['terminal']);u=source['vector'];n=(-u[1],u[0]);scale=length(u)
  source['expectedTangent']=pt(dec(u[0])/scale,dec(u[1])/scale)
  source['expectedLineLength']=float(scale*Decimal('1.5'));source['expectedLineEnd']=pt(dec(s[0])+dec(u[0])*Decimal('1.5'),dec(s[1])+dec(u[1])*Decimal('1.5'))
  for along,normal in [(1,1),(1,-1),(-1,1),(-1,-1),(0,2),(0,-2)]:
   end=pt(s[0]+along*u[0]+normal*n[0],s[1]+along*u[1]+normal*n[1]);e=fracpt(end);v=e[0]-s[0],e[1]-s[1];cross=u[0]*v[1]-u[1]*v[0];q=v[0]*v[0]+v[1]*v[1];k=q/(2*cross);c=s[0]-u[1]*k,s[1]+u[0]*k;r=abs(dec(k))*scale
   a=s[0]-c[0],s[1]-c[1];b=e[0]-c[0],e[1]-c[1];turn=math.degrees(math.atan2(float(dec(a[0]*b[1]-a[1]*b[0])/(r*r)),float(dec(a[0]*b[0]+a[1]*b[1])/(r*r))))%360
   signed=turn if cross>0 else turn-360
   cases.append({'id':f'{source["id"]}_{along}_{normal}','sourceId':source['id'],'end':end,'expected':{'center':pt(*c),'radius':float(r),'signedSweep':signed,'localScale':float(scale)}})
 for source in sources:
  u=source.pop('vector')
  if source['method'].startswith('exact-'):source['exactTangent']={'x':str(u[0].numerator*u[1].denominator),'y':str(u[1].numerator*u[0].denominator)}
result={'schemaVersion':1,'method':__doc__,'sources':sources}
p=Path('verification/coordinator/m36-continuation-oracles.json');p.write_text(json.dumps(result,indent=2)[:-2]+',\n  "cases": [\n'+',\n'.join('    '+json.dumps(c,separators=(',',':')) for c in cases)+'\n  ]\n}\n')
print(json.dumps({'sources':len(sources),'arcConstructions':len(cases),'tangentLines':len(sources)}))
