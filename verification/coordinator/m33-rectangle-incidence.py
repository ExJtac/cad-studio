"""Decimal150 check of actual polyline edges, circular-arc radii and signed area.
Bulge segment area uses an independently evaluated atan Taylor series, cached per bulge.
No production helper imports. Geometry is measured from exact binary64 stored values.
"""
from decimal import Decimal, localcontext
from functools import lru_cache
from pathlib import Path
import json,sys,hashlib
D=Decimal.from_float
@lru_cache(None)
def atan(x):
    term=x;total=x;n=1
    while abs(term)>Decimal('1e-155'):
        term*=-x*x;n+=2;total+=term/n
    return total
def main():
 suffix=sys.argv[1] if len(sys.argv)>1 else 'initial'
 path=Path(f'verification/coordinator/m33-rectangle-actuals-{suffix}.log')
 samples=json.loads(path.read_text());failures=[];counts={'contours':0,'edges':0,'radii':0};maximum={'area':Decimal(0),'radius':Decimal(0),'edge':Decimal(0)}
 with localcontext() as ctx:
  ctx.prec=150
  for sample in samples:
   try:
    actual=sample['actual']['polyline'];vs=actual['vertices'];expected=sample['expected'];evs=expected['vertices']
    vertices=[(D(v['point']['x']),D(v['point']['y']),D(v['bulge'])) for v in vs]
    origin=vertices[0];area=Decimal(0)
    # Match cyclic expected start with closest stored vertex (unique on these controls).
    offset=min(range(len(vs)),key=lambda i:(D(vs[i]['point']['x'])-D(evs[0]['point']['x']))**2+(D(vs[i]['point']['y'])-D(evs[0]['point']['y']))**2)
    for i,(x,y,b) in enumerate(vertices):
     X,Y,_=vertices[(i+1)%len(vertices)];dx=X-x;dy=Y-y
     area+=((x-origin[0])*(Y-origin[1])-(y-origin[1])*(X-origin[0]))/2
     assert dx!=0 or dy!=0,'zero segment retained'
     j=(i-offset)%len(evs);e0,e1=evs[j]['point'],evs[(j+1)%len(evs)]['point']
     ex=D(e1['x'])-D(e0['x']);ey=D(e1['y'])-D(e0['y'])
     norm=(ex*ex+ey*ey).sqrt()
     error=((dx-ex)**2+(dy-ey)**2).sqrt()/min(norm,D(expected['localFeature']))
     maximum['edge']=max(maximum['edge'],error);assert error<Decimal(2)**-24,('edge',str(error));counts['edges']+=1
     if b:
      chord2=dx*dx+dy*dy
      radius2=chord2*(1+b*b)**2/(16*b*b)
      theta=4*atan(b);sine=4*b*(1-b*b)/(1+b*b)**2
      area+=radius2*(theta-sine)/2
      r=D(sample['input']['corner']['radius']);error=abs(radius2.sqrt()/r-1)
      maximum['radius']=max(maximum['radius'],error);assert error<Decimal(2)**-25,('radius',str(error));counts['radii']+=1
    earea=D(expected['signedArea']);error=abs(area/earea-1)
    maximum['area']=max(maximum['area'],error);assert error<Decimal(2)**-25,('signed_area',str(error));counts['contours']+=1
   except Exception as error:failures.append({'id':sample['id'],'error':str(error)})
 report={'schemaVersion':1,'method':__doc__,'passed':counts,'failed':len(failures),'failures':failures,'maxNormalizedErrors':{k:str(v) for k,v in maximum.items()},'input':str(path),'inputSha256':hashlib.sha256(path.read_bytes()).hexdigest()}
 Path(f'verification/coordinator/m33-rectangle-incidence-{suffix}.json').write_text(json.dumps(report,indent=2)+'\n')
 print(json.dumps(report,indent=2));sys.exit(bool(failures))

if __name__ == "__main__": main()
