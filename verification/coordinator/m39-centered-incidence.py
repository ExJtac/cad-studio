"""Independent Decimal120 native-circle center/radius, directed source-ray,
included-angle/chord constraints and finite consumer positions.
"""
from decimal import Decimal,localcontext
from fractions import Fraction as F
from pathlib import Path
import os
output=Path(os.environ["CAD_VERIFICATION_OUTPUT_DIR"]).resolve()
if not Path(os.environ["CAD_VERIFICATION_OUTPUT_DIR"]).is_absolute() or output.is_relative_to(Path.cwd()):
 raise ValueError("CAD_VERIFICATION_OUTPUT_DIR must name an existing temporary directory outside the checkout")
import hashlib,json,runpy,sys
h=runpy.run_path('verification/coordinator/m37-polyline-oracles.py');atan,trig,PI,df=[h[k] for k in ['atan','trig','PI','df']]
D=Decimal.from_float
point=lambda p:(D(p['x']),D(p['y']))
sub=lambda a,b:(a[0]-b[0],a[1]-b[1])
def norm(v):return (v[0]*v[0]+v[1]*v[1]).sqrt()
suffix=sys.argv[1] if len(sys.argv)>1 else 'initial';path=(output / f'm39-centered-actuals-{suffix}.log');samples=json.loads(path.read_text())
counts={k:0 for k in ['nativeCenters','nativeRadii','nativeConsumerPoints','initialTangents','endpointRays','includedAngles','chordLengths','chordBranches']};maximum={k:Decimal(0) for k in counts};failures=[]
def check(kind,error):
 maximum[kind]=max(maximum[kind],error);assert error<Decimal(2)**-24,(kind,str(error));counts[kind]+=1
with localcontext() as ctx:
 ctx.prec=120
 for sample in samples:
  try:
   actual=sample['actual'];definition=sample['input'];a=point(actual['start']);e=point(actual['end']);delta=sub(e,a);b=D(actual['bulge']);length=norm(delta);feature=min(length,abs(b)*length/2)
   center=((a[0]+e[0])/2-delta[1]*(1-b*b)/(4*b),(a[1]+e[1])/2+delta[0]*(1-b*b)/(4*b));radius=length*(1+b*b)/(4*abs(b));ray=sub(a,center);theta=4*atan(b)
   originalCenter=point(definition['center']);initial=sub(a,originalCenter);originalRadius=norm(initial)
   check('nativeCenters',norm(sub(center,originalCenter))/originalRadius);check('nativeRadii',abs(radius-originalRadius)/originalRadius)
   tangent=((1-b*b)*delta[0]+2*b*delta[1],(1-b*b)*delta[1]-2*b*delta[0]);desired=(-initial[1],initial[0]) if b>0 else (initial[1],-initial[0])
   assert desired[0]*tangent[0]+desired[1]*tangent[1]>0
   check('initialTangents',abs(desired[0]*tangent[1]-desired[1]*tangent[0])/norm(desired)/norm(tangent))
   for index,t in enumerate([Decimal(0),Decimal('.25'),Decimal('.5'),Decimal('.75'),Decimal(1)]):
    co,si=trig(theta*t*180/PI);q=(center[0]+ray[0]*co-ray[1]*si,center[1]+ray[0]*si+ray[1]*co)
    check('nativeConsumerPoints',norm(sub(q,point(sample['consumerPoints'][index])))/feature)
   if definition['kind']=='ray':
    requested=sub(point(definition['endDirection']),originalCenter);realized=sub(e,originalCenter)
    assert requested[0]*realized[0]+requested[1]*realized[1]>0
    check('endpointRays',abs(requested[0]*realized[1]-requested[1]*realized[0])/norm(requested)/norm(realized))
   elif definition['kind']=='angle':
    angle=D(definition['angle']);check('includedAngles',abs(theta*180/PI-angle)/min(abs(angle),360-abs(angle)))
   else:
    requested=D(definition['chord']);check('chordLengths',abs(length-abs(requested))/abs(requested))
    sx,sy=F(definition['start']['x']),F(definition['start']['y']);cx,cy=F(definition['center']['x']),F(definition['center']['y']);exactR2=(sx-cx)**2+(sy-cy)**2
    if F(definition['chord'])**2==4*exactR2:assert abs(b)==1
    else:assert abs(b)<1 if requested>0 else abs(b)>1
    assert (b<0)==definition['clockwise'];counts['chordBranches']+=1
  except Exception as error:failures.append({'id':sample['id'],'error':str(error)})
report={'schemaVersion':1,'method':__doc__,'passed':counts,'failed':len(failures),'failures':failures,'maxNormalizedErrors':{k:str(v) for k,v in maximum.items()},'input':str(path),'inputSha256':hashlib.sha256(path.read_bytes()).hexdigest()}
(output / f'm39-centered-incidence-{suffix}.json').write_text(json.dumps(report,indent=2)+'\n');print(json.dumps({**report,'failures':failures[:25]},indent=2));sys.exit(bool(failures))
