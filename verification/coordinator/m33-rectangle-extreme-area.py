from decimal import Decimal,localcontext
from pathlib import Path
import json,runpy,hashlib
D=Decimal.from_float
atan=runpy.run_path('verification/coordinator/m33-rectangle-incidence.py')['atan']
source=Path('verification/coordinator/m33-rectangle-extremes.json');data=json.loads(source.read_text())
reports=[]
with localcontext() as ctx:
 ctx.prec=150
 for record in data['reports']:
  if record['id'] not in ['area-unequal-chamfer','gross-area-overflow-fillet','finite-target-realized-area-overflow']:continue
  result=record['result'];vs=result['polyline']['vertices'];o=vs[0]['point'];area=Decimal(0);radii=[]
  for i,v in enumerate(vs):
   w=vs[(i+1)%len(vs)];x=D(v['point']['x'])-D(o['x']);y=D(v['point']['y'])-D(o['y']);X=D(w['point']['x'])-D(o['x']);Y=D(w['point']['y'])-D(o['y'])
   area+=(x*Y-y*X)/2
   b=D(v['bulge'])
   if b:
    r2=((X-x)**2+(Y-y)**2)*(1+b*b)**2/(16*b*b)
    area+=r2*(4*atan(b)-4*b*(1-b*b)/(1+b*b)**2)/2;radii.append(r2.sqrt())
  target=D(1.65e308 if record['id']=='gross-area-overflow-fillet' else float.fromhex('0x1.fffffffffffffp1023') if record['id']=='finite-target-realized-area-overflow' else 1.)
  relative=abs(area/target-1);assert relative<Decimal(2)**-25
  if record['id']=='finite-target-realized-area-overflow':
   assert area>D(float.fromhex('0x1.fffffffffffffp1023'));assert 'area' not in result
  if record['id']=='gross-area-overflow-fillet':
   assert len(radii)==4
   for r in radii:assert abs(r/D(7e153)-1)<Decimal(2)**-25
   assert D(result['length'])*D(result['width'])>D(float.fromhex('0x1.fffffffffffffp1023'))
  reports.append({'id':record['id'],'actualSignedArea':str(area),'targetArea':str(target),'relativeError':str(relative),'actualArcRadii':[str(r) for r in radii]})
report={'method':'Independent Decimal150 signed shoelace and bulge-sector evaluation of exact stored binary64 vertices. Verifies unequal chamfer, finite net fillet area with overflowing gross box, and truthful unavailable report for slightly out-of-range realized area.','passed':len(reports),'failed':0,'reports':reports,'sourceSha256':hashlib.sha256(source.read_bytes()).hexdigest()}
Path('verification/coordinator/m33-rectangle-extreme-area.json').write_text(json.dumps(report,indent=2)+'\n');print(json.dumps({'passed':len(reports),'failed':0}))
