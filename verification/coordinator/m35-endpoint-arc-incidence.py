from decimal import Decimal,localcontext
from pathlib import Path
import json,runpy,sys,hashlib
helpers=runpy.run_path('verification/coordinator/m34-arc-incidence.py');actual_point=helpers['actual_point'];trig=helpers['trig'];D=Decimal.from_float
suffix=sys.argv[1] if len(sys.argv)>1 else 'initial'
prefix=sys.argv[2] if len(sys.argv)>2 else 'm35-endpoint-arc'
p=Path(f'verification/coordinator/{prefix}-actuals-{suffix}.log');samples=json.loads(p.read_text());failures=[];counts={'constructions':0,'endpointAndMidpointChecks':0,'sourceEndpointIncidences':0,'requestedRadii':0,'signedAngles':0,'tangents':0};maximum={'point':Decimal(0),'incidence':Decimal(0),'tangent':Decimal(0)}
def vector(p):return D(p['x']),D(p['y'])
def distance(a,b):return ((a[0]-b[0])**2+(a[1]-b[1])**2).sqrt()
with localcontext() as ctx:
 ctx.prec=120
 for sample in samples:
  try:
   arc=sample['actual']['arc'];definition=sample['input'];expected=sample['expected'];scale=D(expected['localFeature']);a=actual_point(arc,Decimal(0));b=actual_point(arc,Decimal(1));middle=actual_point(arc,Decimal('.5'))
   start,end=(a,b) if expected['signedSweep']>0 else (b,a)
   for actual,wanted in [(start,definition['start']),(end,definition['end']),(middle,expected['midpoint'])]:
    error=distance(actual,vector(wanted))/scale;maximum['point']=max(maximum['point'],error);assert error<Decimal(2)**-24,('point',str(error));counts['endpointAndMidpointChecks']+=1
   center=vector(arc['center']);radius=D(arc['radius'])
   for point in [definition['start'],definition['end']]:
    error=abs(distance(vector(point),center)-radius)/scale;maximum['incidence']=max(maximum['incidence'],error);assert error<Decimal(2)**-24,('incidence',str(error));counts['sourceEndpointIncidences']+=1
   if definition['kind']=='radius':assert radius==D(definition['radius']).copy_abs(), 'requested binary64 radius';counts['requestedRadii']+=1
   if definition['kind']=='end-angle':assert D(sample['actual']['signedSweep'])==D(definition['angle']);counts['signedAngles']+=1
   if definition['kind']=='tangent':
    clockwise=sample['actual']['signedSweep']<0;angle=D(arc['startAngle'])+(D(arc['sweepAngle']) if clockwise else 0);co,si=trig(angle);t=(si,-co) if clockwise else (-si,co);wanted=trig(D(definition['direction']));error=distance(t,wanted);maximum['tangent']=max(maximum['tangent'],error);assert error<Decimal(2)**-25,('tangent',str(error));counts['tangents']+=1
   counts['constructions']+=1
  except Exception as error:failures.append({'id':sample['id'],'error':str(error)})
report={'schemaVersion':1,'method':'Independent Decimal120 reconstruction of stored canonical native arcs: authored endpoints/midpoint, original endpoint-circle incidence, requested radii, signed included angles and directed starting tangent.','passed':counts,'failed':len(failures),'failures':failures,'maxNormalizedErrors':{k:str(v) for k,v in maximum.items()},'input':str(p),'inputSha256':hashlib.sha256(p.read_bytes()).hexdigest()};Path(f'verification/coordinator/{prefix}-incidence-{suffix}.json').write_text(json.dumps(report,indent=2)+'\n');print(json.dumps(report,indent=2));sys.exit(bool(failures))
