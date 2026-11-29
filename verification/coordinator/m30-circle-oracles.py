"""Independent exact Fraction center and high-precision Decimal radius oracles."""
import json,random
from decimal import Decimal,localcontext
from fractions import Fraction as F
from pathlib import Path

def oracle(points):
 a,b,c=[tuple(F(v) for v in p) for p in points]
 ux,uy=b[0]-a[0],b[1]-a[1];vx,vy=c[0]-a[0],c[1]-a[1]
 det=ux*vy-uy*vx
 if not det:return {'collinear':True}
 uu=ux*ux+uy*uy;vv=vx*vx+vy*vy
 x=(uu*vy-vv*uy)/(2*det);y=(ux*vv-vx*uu)/(2*det)
 r2=x*x+y*y
 with localcontext() as ctx:
  ctx.prec=250
  radius=float((Decimal(r2.numerator)/Decimal(r2.denominator)).sqrt())
 return {'center':{'x':float(a[0]+x),'y':float(a[1]+y)},'radius':radius}

cases=[]
for offset in [0.,1e6,1e9]:
 for scale in [.5,1.,16.,1024.]:
  points=[[offset,-offset],[offset+4*scale,-offset],[offset,-offset+3*scale]]
  cases.append({'id':f'right-{offset}-{scale}','points':points,'expected':oracle(points),'admission':'required'})
rng=random.Random(300)
while sum(x['id'].startswith('integer-') for x in cases)<48:
 points=[[float(rng.randint(-100,100)),float(rng.randint(-100,100))] for _ in range(3)]
 a,b,c=points;area=(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0])
 if abs(area)<100:continue
 cases.append({'id':f'integer-{len(cases)}','points':points,'expected':oracle(points),'admission':'required'})
for power in [-1060,-900,-400,400,900]:
 scale=2.**power;points=[[0.,0.],[4*scale,0.],[0.,3*scale]]
 cases.append({'id':f'binary-scale-{power}','points':points,'expected':oracle(points),'admission':'required'})
for name,points in [('overflow-difference',[[-1e308,0.],[1e308,0.],[0.,1e308]]),('large-valid',[[-8e307,0.],[8e307,0.],[0.,8e307]]),('shallow-exact',[[0.,0.],[2.,0.],[1.,2.**-20]]),('shallow-inexact',[[0.,0.],[2.,0.],[1.,1e-6]])]:
 cases.append({'id':name,'points':points,'expected':oracle(points),'admission':'probe' if name.startswith('shallow') else 'refuse_extent' if name=='overflow-difference' else 'required'})
for case in cases:
 a,b=[tuple(F(v) for v in p) for p in case['points'][:2]]
 radiusSquared=((b[0]-a[0])**2+(b[1]-a[1])**2)/4
 with localcontext() as ctx:
  ctx.prec=250
  radius=float((Decimal(radiusSquared.numerator)/Decimal(radiusSquared.denominator)).sqrt())
 case['twoPointExpected']={'center':{'x':float((a[0]+b[0])/2),'y':float((a[1]+b[1])/2)},'radius':radius}
path=Path('verification/coordinator/m30-circle-oracles.json')
path.write_text(json.dumps({'basis':'Python Fraction arithmetic on exact input binary64 values; Decimal250digit sqrt rounded once tofloat. No application geometry imported.','cases':cases},indent=2)+'\n')
print(json.dumps({'cases':len(cases),'required':sum(x['admission']=='required' for x in cases),'probe':sum(x['admission']=='probe' for x in cases)}))
