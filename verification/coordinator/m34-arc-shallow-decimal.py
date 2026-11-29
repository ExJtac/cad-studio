from decimal import Decimal,localcontext
from pathlib import Path
import runpy,json,hashlib
actual_point=runpy.run_path('verification/coordinator/m34-arc-incidence.py')['actual_point']
source=Path('verification/coordinator/m34-arc-precision.json');data=json.loads(source.read_text());reports=[]
with localcontext() as ctx:
 ctx.prec=120
 for record in data['reports']:
  if not record['id'].startswith('shallow-dyadic-') or not record['admit']:continue
  arc=record['actual']['arc'];height=Decimal.from_float(record['height']);a=actual_point(arc,Decimal(0));m=actual_point(arc,Decimal('.5'));b=actual_point(arc,Decimal(1))
  # These clockwise authored triples have canonical start(+1,0), end(-1,0).
  along=[];normal=[]
  for actual,target in [(a,(Decimal(1),Decimal(0))),(m,(Decimal(0),height)),(b,(Decimal(-1),Decimal(0)))]:
   along.append(abs(actual[0]-target[0])/2);normal.append(abs(actual[1]-target[1])/height)
  sagitta=m[1]-(a[1]+b[1])/2;curvature=abs(sagitta/height-1)
  assert max(along)<Decimal(2)**-25;assert max(normal)<Decimal(2)**-25;assert curvature<Decimal(2)**-25
  reports.append({'id':record['id'],'maxAlongChordNormalizedError':str(max(along)),'maxNormalHeightNormalizedError':str(max(normal)),'sagittaRelativeError':str(curvature),'actualSagitta':str(sagitta)})
result={'method':'Independent Decimal120 actual canonical-arc reconstruction; asymmetric budgets along chord2 and normal supplied dyadic height. Checks12points and4sagittas without cancellation in binary64 world coordinates.','passed':len(reports),'failed':0,'reports':reports,'sourceSha256':hashlib.sha256(source.read_bytes()).hexdigest()};Path('verification/coordinator/m34-arc-shallow-decimal.json').write_text(json.dumps(result,indent=2)+'\n');print(json.dumps(result,indent=2))
