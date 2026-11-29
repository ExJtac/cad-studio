"""Check realized binary64 outputs against original source geometry in Decimal300."""
import json, hashlib, sys
from decimal import Decimal as D,getcontext
from pathlib import Path
getcontext().prec=300
p=Path('verification/coordinator/m31-tangent-actuals.log')
rows=json.loads(p.read_text()); failures=[]; maximum=D(0); checks=0
budget=D(2)**-24  # Four times sqrt(binary64 epsilon), normalized to requested radius.
def pt(p):return (D.from_float(p['x']),D.from_float(p['y']))
def sub(a,b):return (a[0]-b[0],a[1]-b[1])
def dot(a,b):return a[0]*b[0]+a[1]*b[1]
def cross(a,b):return a[0]*b[1]-a[1]*b[0]
def length(a):return dot(a,a).sqrt()
for row in rows:
 c=pt(row['actual']['circle']['center']);r=D.from_float(row['radius'])
 for i,name in enumerate(['first','second']):
  source=row[name]['source'];t=pt(row['actual']['contacts'][i]);delta=sub(t,c)
  errors={'resultContact':abs(length(delta)-r)/r}
  if source['kind']=='line':
   start=pt(source['start']);direction=sub(pt(source['end']),start);span=length(direction)
   errors['sourceContact']=abs(cross(sub(t,start),direction))/span/r
   errors['centerLineRadius']=abs(abs(cross(sub(c,start),direction))/span-r)/r
   errors['normalContact']=abs(dot(delta,direction))/span/r
  else:
   origin=pt(source['center']);s=D.from_float(source['radius']);d=length(sub(c,origin))
   errors['sourceContact']=abs(length(sub(t,origin))-s)/r
   errors['centerTangency']=min(abs(d-(s+r)),abs(d-abs(s-r)))/r
   errors['normalContact']=abs(cross(delta,sub(t,origin)))/r/s
  for key,error in errors.items():
   checks+=1;maximum=max(maximum,error)
   if error>budget:failures.append({'id':row['id'],'operand':name,'check':key,'normalizedError':str(error)})
report={'cases':len(rows),'checks':checks,'failed':len(failures),'failures':failures,'maximumNormalizedError':str(maximum),'normalizedBudget':str(budget),'inputSha256':hashlib.sha256(p.read_bytes()).hexdigest(),'sourceHashes':json.loads(Path(sys.argv[2] if len(sys.argv)>2 else 'verification/coordinator/m31-tangent-controls-initial.json').read_text())['sourceFiles']}
Path(sys.argv[1] if len(sys.argv)>1 else 'verification/coordinator/m31-tangent-incidence-initial.json').write_text(json.dumps(report,indent=2)+'\n')
print(json.dumps(report));raise SystemExit(bool(failures))
