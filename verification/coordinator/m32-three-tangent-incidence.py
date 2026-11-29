"""Independent Decimal300 incidence of actual stored triple-tangency outputs."""
import json,sys,hashlib
from decimal import Decimal as D,getcontext
from pathlib import Path
getcontext().prec=300
phase=sys.argv[1] if len(sys.argv)>1 else 'final'
p=Path('verification/coordinator/m32-three-tangent-actuals-'+phase+'.log')
rows=json.loads(p.read_text());failures=[];maximum=D(0);checks=0
budget=D(6)*D(2)**-27

def pt(p):return tuple(D.from_float(p[k]) for k in ['x','y'])
def sub(a,b):return (a[0]-b[0],a[1]-b[1])
def dot(a,b):return a[0]*b[0]+a[1]*b[1]
def cross(a,b):return a[0]*b[1]-a[1]*b[0]
def length(a):return dot(a,a).sqrt()
for row in rows:
 c=pt(row['actual']['circle']['center']);r=D.from_float(row['actual']['circle']['radius'])
 for i,operand in enumerate(row['inputs']):
  source=operand['source'];t=pt(row['actual']['contacts'][i]);delta=sub(t,c)
  local=min(r,D.from_float(source['radius'])) if source['kind']=='circle' else r
  errors={'resultContact':abs(length(delta)-r)/local}
  if source['kind']=='line':
   start=pt(source['start']);direction=sub(pt(source['end']),start);span=length(direction)
   errors['sourceContact']=abs(cross(sub(t,start),direction))/span/local
   errors['centerLineRadius']=abs(abs(cross(sub(c,start),direction))/span-r)/local
   errors['normalContact']=abs(dot(delta,direction))/span/local
  else:
   origin=pt(source['center']);s=D.from_float(source['radius']);arm=sub(c,origin);distance=length(arm)
   errors['sourceContact']=abs(length(sub(t,origin))-s)/local
   errors['centerTangency']=min(abs(distance-(s+r)),abs(distance-abs(s-r)))/local
   errors['normalContact']=abs(cross(arm,sub(t,origin)))/distance/local if distance else D('Infinity')
  for name,error in errors.items():
   checks+=1;maximum=max(maximum,error)
   if error>budget:failures.append({'id':row['id'],'operand':i,'check':name,'errorOverSmallerRadius':str(error)})
report={'cases':len(rows),'checks':checks,'failed':len(failures),'failures':failures,'maximumErrorOverSmallerRadius':str(maximum),'budget':str(budget),'inputSha256':hashlib.sha256(p.read_bytes()).hexdigest(),'controlRecord':'verification/coordinator/m32-three-tangent-controls-'+phase+'.json'}
Path('verification/coordinator/m32-three-tangent-incidence-'+phase+'.json').write_text(json.dumps(report,indent=2)+'\n')
print(json.dumps(report));raise SystemExit(bool(failures))
