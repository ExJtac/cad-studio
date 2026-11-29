"""Independent Decimal120 checks of encoded native bulges and consumer positions.
Measures native-circle samples, original through-point incidence and branch,
directed tangent agreement, and included-angle realization without canonical ARC.
"""
from decimal import Decimal,localcontext
from pathlib import Path
import os
output=Path(os.environ["CAD_VERIFICATION_OUTPUT_DIR"]).resolve()
if not Path(os.environ["CAD_VERIFICATION_OUTPUT_DIR"]).is_absolute() or output.is_relative_to(Path.cwd()):
 raise ValueError("CAD_VERIFICATION_OUTPUT_DIR must name an existing temporary directory outside the checkout")
import hashlib,json,math,runpy,sys
helpers=runpy.run_path('verification/coordinator/m37-polyline-oracles.py');atan=helpers['atan'];trig=helpers['trig'];PI=helpers['PI']
D=Decimal.from_float
point=lambda p:(D(p['x']),D(p['y']))
sub=lambda a,b:(a[0]-b[0],a[1]-b[1])
def norm(v):return (v[0]*v[0]+v[1]*v[1]).sqrt()
suffix=sys.argv[1] if len(sys.argv)>1 else 'initial';prefix=sys.argv[2] if len(sys.argv)>2 else 'm37-polyline';p=(output / f'{prefix}-actuals-{suffix}.log');samples=json.loads(p.read_text())
counts={'nativeConsumerPoints':0,'throughIncidence':0,'throughBranch':0,'directedTangents':0,'includedAngles':0};maximum={k:Decimal(0) for k in counts};failures=[]
def check(kind,error):
 maximum[kind]=max(maximum[kind],error);assert error<Decimal(2)**-24,(kind,str(error));counts[kind]+=1
with localcontext() as ctx:
 ctx.prec=120
 for sample in samples:
  try:
   actual=sample['actual'];definition=sample['input'];expected=sample['expected'];a=point(actual['start']);e=point(actual['end']);delta=sub(e,a);b=D(actual['bulge']);l=norm(delta);feature=min(l,abs(b)*l/2)
   c=((a[0]+e[0])/2-delta[1]*(1-b*b)/(4*b),(a[1]+e[1])/2+delta[0]*(1-b*b)/(4*b));r=l*(1+b*b)/(4*abs(b));ray=sub(a,c);theta=4*atan(b)
   for index,t in enumerate([Decimal(0),Decimal('.25'),Decimal('.5'),Decimal('.75'),Decimal(1)]):
    co,si=trig(theta*t*180/PI);q=(c[0]+ray[0]*co-ray[1]*si,c[1]+ray[0]*si+ray[1]*co)
    check('nativeConsumerPoints',norm(sub(q,point(sample['consumerPoints'][index])))/feature)
   if definition['kind']=='3p':
    m=point(definition['through']);arm=sub(m,a);altitude=abs(delta[0]*arm[1]-delta[1]*arm[0])/l
    check('throughIncidence',abs(norm(sub(m,c))-r)/altitude)
    other=sub(m,c);cross=ray[0]*other[1]-ray[1]*other[0];dot=ray[0]*other[0]+ray[1]*other[1];turn=math.atan2(float(cross/(r*r)),float(dot/(r*r)))
    progress=(turn if b>0 else -turn)%(2*math.pi);assert 0<progress<float(abs(theta)),('branch',progress,float(abs(theta)));counts['throughBranch']+=1
   if definition['kind']=='tangent':
    u=(Decimal(definition['tangent']['x']),Decimal(definition['tangent']['y']));v=((1-b*b)*delta[0]+2*b*delta[1],(1-b*b)*delta[1]-2*b*delta[0]);assert u[0]*v[0]+u[1]*v[1]>0
    check('directedTangents',abs(u[0]*v[1]-u[1]*v[0])/norm(u)/norm(v))
   if definition['kind']=='angle':
    angle=D(definition['angle']);check('includedAngles',abs(theta*180/PI-angle)/min(abs(angle),360-abs(angle)))
  except Exception as error:failures.append({'id':sample['id'],'error':str(error)})
report={'schemaVersion':1,'method':__doc__,'passed':counts,'failed':len(failures),'failures':failures,'maxNormalizedErrors':{k:str(v) for k,v in maximum.items()},'input':str(p),'inputSha256':hashlib.sha256(p.read_bytes()).hexdigest()}
(output / f'{prefix}-incidence-{suffix}.json').write_text(json.dumps(report,indent=2)+'\n');print(json.dumps({**report,'failures':failures[:20]},indent=2));sys.exit(bool(failures))
