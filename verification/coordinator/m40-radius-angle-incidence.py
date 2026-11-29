"""Independent Decimal120 checks of stored native radius, included angle,
forward chord direction/length, branch and actual finite consumer positions.
"""
from decimal import Decimal,localcontext
from pathlib import Path
import os
output=Path(os.environ["CAD_VERIFICATION_OUTPUT_DIR"]).resolve()
if not Path(os.environ["CAD_VERIFICATION_OUTPUT_DIR"]).is_absolute() or output.is_relative_to(Path.cwd()):
 raise ValueError("CAD_VERIFICATION_OUTPUT_DIR must name an existing temporary directory outside the checkout")
import hashlib,json,runpy,sys
h=runpy.run_path('verification/coordinator/m37-polyline-oracles.py');atan,trig,PI=[h[k] for k in ['atan','trig','PI']]
D=Decimal.from_float
point=lambda p:(D(p['x']),D(p['y']))
sub=lambda a,b:(a[0]-b[0],a[1]-b[1])
def norm(v):return (v[0]*v[0]+v[1]*v[1]).sqrt()
suffix=sys.argv[1] if len(sys.argv)>1 else 'initial';path=(output / f'm40-radius-angle-actuals-{suffix}.log');samples=json.loads(path.read_text())
counts={k:0 for k in ['nativeRadii','includedAngles','chordDirections','chordLengths','selectedBranches','nativeConsumerPoints']};maximum={k:Decimal(0) for k in counts};failures=[]
def check(kind,error):
 maximum[kind]=max(maximum[kind],error);assert error<Decimal(2)**-24,(kind,str(error));counts[kind]+=1
with localcontext() as ctx:
 ctx.prec=120
 for sample in samples:
  try:
   actual=sample['actual'];definition=sample['input'];a=point(actual['start']);e=point(actual['end']);delta=sub(e,a);b=D(actual['bulge']);length=norm(delta);feature=min(length,abs(b)*length/2)
   center=((a[0]+e[0])/2-delta[1]*(1-b*b)/(4*b),(a[1]+e[1])/2+delta[0]*(1-b*b)/(4*b));radius=length*(1+b*b)/(4*abs(b));ray=sub(a,center);theta=4*atan(b)
   requestedRadius=D(definition['radius']);angle=D(definition['angle']);direction=sub(point(definition['directionPoint']),a)
   check('nativeRadii',abs(radius-requestedRadius)/requestedRadius);check('includedAngles',abs(theta*180/PI-angle)/min(abs(angle),360-abs(angle)))
   assert delta[0]*direction[0]+delta[1]*direction[1]>0
   check('chordDirections',abs(delta[0]*direction[1]-delta[1]*direction[0])/length/norm(direction))
   _,sine=trig(min(abs(angle),360-abs(angle))/2);expectedLength=2*requestedRadius*sine
   check('chordLengths',abs(length-expectedLength)/expectedLength)
   assert (b<0)==(angle<0)
   if abs(angle)==180:assert abs(b)==1
   else:assert abs(b)<1 if abs(angle)<180 else abs(b)>1
   counts['selectedBranches']+=1
   for index,t in enumerate([Decimal(0),Decimal('.25'),Decimal('.5'),Decimal('.75'),Decimal(1)]):
    co,si=trig(theta*t*180/PI);q=(center[0]+ray[0]*co-ray[1]*si,center[1]+ray[0]*si+ray[1]*co)
    check('nativeConsumerPoints',norm(sub(q,point(sample['consumerPoints'][index])))/feature)
  except Exception as error:failures.append({'id':sample['id'],'error':str(error)})
report={'schemaVersion':1,'method':__doc__,'passed':counts,'failed':len(failures),'failures':failures,'maxNormalizedErrors':{k:str(v) for k,v in maximum.items()},'input':str(path),'inputSha256':hashlib.sha256(path.read_bytes()).hexdigest()}
(output / f'm40-radius-angle-incidence-{suffix}.json').write_text(json.dumps(report,indent=2)+'\n');print(json.dumps({**report,'failures':failures[:25]},indent=2));sys.exit(bool(failures))
