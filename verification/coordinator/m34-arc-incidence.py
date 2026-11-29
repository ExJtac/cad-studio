"""Independent Decimal120 reconstruction of actual native arc definitions.
Checks endpoints, midpoint, source-ray incidence, requested chord and three-point circle incidence.
Angles are interpreted from stored binary64 degrees; trig uses a Decimal Taylor series.
"""
from decimal import Decimal,localcontext
from functools import lru_cache
from pathlib import Path
import hashlib,json,sys
D=Decimal.from_float
PI=Decimal('3.1415926535897932384626433832795028841971693993751058209749445923078164062862089986280348253421170679821480865132823066470938446095505822317253594081284811174502841027019385')
@lru_cache(None)
def trig(degrees):
 x=(degrees%360)*PI/180
 if x>PI:x-=2*PI
 sine=st=x;cosine=ct=Decimal(1);n=0
 while abs(st)+abs(ct)>Decimal('1e-125'):
  n+=1;st*=-x*x/((2*n)*(2*n+1));ct*=-x*x/((2*n-1)*(2*n));sine+=st;cosine+=ct
 return cosine,sine

def vector(p):return D(p['x']),D(p['y'])
def sub(p,q):return p[0]-q[0],p[1]-q[1]
def norm(p):return (p[0]*p[0]+p[1]*p[1]).sqrt()
def actual_point(arc,t):
 co,si=trig(D(arc['startAngle'])+D(arc['sweepAngle'])*t);r=D(arc['radius']);c=vector(arc['center']);return c[0]+r*co,c[1]+r*si

def main():
 suffix=sys.argv[1] if len(sys.argv)>1 else 'initial'
 prefix=sys.argv[2] if len(sys.argv)>2 else 'm34-arc'
 p=Path(f'verification/coordinator/{prefix}-actuals-{suffix}.log');samples=json.loads(p.read_text());failures=[];counts={'constructions':0,'endpointAndMidpointChecks':0,'threePointIncidences':0,'rayChecks':0,'chordChecks':0};maximum={'point':Decimal(0),'incidence':Decimal(0),'ray':Decimal(0),'chord':Decimal(0)}
 with localcontext() as ctx:
  ctx.prec=120
  for sample in samples:
   try:
    arc=sample['actual']['arc'];expected=sample['expected'];definition=sample['input'];scale=D(expected['localFeature']);a=actual_point(arc,Decimal(0));b=actual_point(arc,Decimal(1));middle=actual_point(arc,Decimal('.5'))
    first,last=(a,b) if expected['signedSweep']>0 else (b,a)
    for actual,wanted in [(first,expected['logicalStart']),(last,expected['logicalEnd']),(middle,expected['midpoint'])]:
     error=norm(sub(actual,vector(wanted)))/scale;maximum['point']=max(maximum['point'],error);assert error<Decimal(2)**-24,('point',str(error));counts['endpointAndMidpointChecks']+=1
    c=vector(arc['center']);r=D(arc['radius'])
    if definition['kind']=='3p':
     points=[vector(definition[k]) for k in ['start','through','end']];u=sub(points[1],points[0]);v=sub(points[2],points[0]);altitude=abs(u[0]*v[1]-u[1]*v[0])/max(norm(u),norm(v),norm(sub(points[2],points[1])))
     for point in points:
      error=abs(norm(sub(point,c))-r)/altitude;maximum['incidence']=max(maximum['incidence'],error);assert error<Decimal(2)**-25,('incidence',str(error));counts['threePointIncidences']+=1
    elif definition['kind']=='center':
     ray=sub(vector(definition['endDirection']),c);end=sub(last,c);error=abs(ray[0]*end[1]-ray[1]*end[0])/norm(ray)/scale;maximum['ray']=max(maximum['ray'],error);assert error<Decimal(2)**-24,('ray',str(error));assert ray[0]*end[0]+ray[1]*end[1]>0;counts['rayChecks']+=1
    elif definition['kind']=='chord':
     chord=abs(D(definition['chord']));error=abs(norm(sub(last,first))/chord-1);maximum['chord']=max(maximum['chord'],error);assert error<Decimal(2)**-25,('chord',str(error));counts['chordChecks']+=1
    counts['constructions']+=1
   except Exception as error:failures.append({'id':sample['id'],'error':str(error)})
 report={'schemaVersion':1,'method':__doc__,'passed':counts,'failed':len(failures),'failures':failures,'maxNormalizedErrors':{k:str(v) for k,v in maximum.items()},'input':str(p),'inputSha256':hashlib.sha256(p.read_bytes()).hexdigest()}
 Path(f'verification/coordinator/{prefix}-incidence-{suffix}.json').write_text(json.dumps(report,indent=2)+'\n');print(json.dumps({**report,'failures':failures[:20]},indent=2));sys.exit(bool(failures))

if __name__ == "__main__": main()
