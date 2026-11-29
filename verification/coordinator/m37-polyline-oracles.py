"""Independent Fraction/Decimal120 mixed-polyline arc construction controls.
Three-point bulges use exact original inscribed-angle dot/cross facts.
Tangent bulges use exact directed vectors; angle inputs use independent Decimal trig.
Expected geometry is evaluated from chord-relative bulge circles without canonical ARC.
"""
from decimal import Decimal,localcontext
from fractions import Fraction as F
from functools import lru_cache
from pathlib import Path
import json,math,runpy
helpers=runpy.run_path('verification/coordinator/m34-arc-incidence.py');trig=helpers['trig'];PI=helpers['PI']
D=Decimal.from_float
pt=lambda x,y:{'x':float(x),'y':float(y)}
def df(q):return Decimal(q.numerator)/Decimal(q.denominator)
def fp(p):return F(p['x']),F(p['y'])
@lru_cache(None)
def atan(x):
 if x<0:return -atan(-x)
 if x>1:return PI/2-atan(1/x)
 y=x
 for _ in range(4):y=y/(1+(1+y*y).sqrt())
 term=total=y;n=1
 while abs(term)>Decimal('1e-125'):
  term*=-y*y;n+=2;total+=term/n
 return total*16

def geometry(start,end,b):
 sx,sy=D(start['x']),D(start['y']);dx=D(end['x'])-sx;dy=D(end['y'])-sy;length=(dx*dx+dy*dy).sqrt();theta=4*atan(b)
 cx=(sx+D(end['x']))/2-dy*(1-b*b)/(4*b);cy=(sy+D(end['y']))/2+dx*(1-b*b)/(4*b)
 radius=length*(1+b*b)/(4*abs(b));a=(sx-cx,sy-cy);positions=[]
 for t in [Decimal(0),Decimal('.25'),Decimal('.5'),Decimal('.75'),Decimal(1)]:
  co,si=trig(theta*t*180/PI);positions.append(pt(cx+a[0]*co-a[1]*si,cy+a[0]*si+a[1]*co))
 denom=(1+b*b)*length
 initial=pt(((1-b*b)*dx+2*b*dy)/denom,((1-b*b)*dy-2*b*dx)/denom)
 terminal=pt(((1-b*b)*dx-2*b*dy)/denom,((1-b*b)*dy+2*b*dx)/denom)
 return {'bulge':float(b),'center':pt(cx,cy),'radius':float(radius),'signedDegrees':float(theta*180/PI),'points':positions,'initialTangent':initial,'terminalTangent':terminal,'chordLength':float(length),'sagitta':float(abs(b)*length/2)}

def three_bulge(start,through,end):
 s,m,e=fp(start),fp(through),fp(end);u=(s[0]-m[0],s[1]-m[1]);v=(e[0]-m[0],e[1]-m[1]);dot=u[0]*v[0]+u[1]*v[1];cross=u[0]*v[1]-u[1]*v[0];assert cross
 a=df(dot);c=df(abs(cross));root=(a*a+c*c).sqrt();magnitude=(root+a)/c if a>=0 else c/(root-a)
 return -magnitude if cross>0 else magnitude

def main():
 cases=[]
 with localcontext() as ctx:
  ctx.prec=120
  for tag,scale,ox,oy in [('unit',1.,0.,0.),('small',2.**-200,0.,0.),('large',2.**200,0.,0.),('translated',1.,1e6,-2e6)]:
   for vi,(vx,vy) in enumerate([(6,0),(0,6),(6,8),(-7,3)]):
    start=pt(ox+scale,oy-2*scale);end=pt(ox+(1+vx)*scale,oy+(-2+vy)*scale);s,e=fp(start),fp(end);dx,dy=e[0]-s[0],e[1]-s[1]
    for nominal in [.0625,.25,.5,1,2,4,16,-.0625,-.25,-.5,-1,-2,-4,-16]:
     b=F(nominal);tx=(1-b*b)*dx+2*b*dy;ty=(1-b*b)*dy-2*b*dx;tangent={'x':str(tx.numerator*ty.denominator),'y':str(ty.numerator*tx.denominator)}
     expected=geometry(start,end,D(nominal));cases.append({'id':f'tangent_{tag}_{vi}_{nominal}','input':{'kind':'tangent','start':start,'end':end,'tangent':tangent},'expected':expected})
     for ti in [1,2,3]:
      through=expected['points'][ti]
      exact=three_bulge(start,through,end)
      cases.append({'id':f'three_{tag}_{vi}_{nominal}_{ti}','input':{'kind':'3p','start':start,'through':through,'end':end},'expected':geometry(start,end,exact)})
    for angle in [30,90,180,270,350,359,-30,-90,-180,-270,-350,-359]:
     co,si=trig(Decimal(angle)/4);b=si/co
     cases.append({'id':f'angle_{tag}_{vi}_{angle}','input':{'kind':'angle','start':start,'end':end,'angle':angle},'expected':geometry(start,end,b)})
 path=Path('verification/coordinator/m37-polyline-oracles.json');path.write_text('{\n  "schemaVersion":1,\n  "method":'+json.dumps(__doc__)+',\n  "cases":[\n'+',\n'.join('    '+json.dumps(c,separators=(',',':')) for c in cases)+'\n  ]\n}\n')
 print(json.dumps({'cases':len(cases),'tangent':sum(c['input']['kind']=='tangent' for c in cases),'threePoint':sum(c['input']['kind']=='3p' for c in cases),'angle':sum(c['input']['kind']=='angle' for c in cases)}))

if __name__ == "__main__":main()
