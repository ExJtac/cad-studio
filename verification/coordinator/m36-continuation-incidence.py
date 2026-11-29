"""Independent Decimal120 native geometry and directed tangency checks.
Reconstructs native circular endpoints directly from stored binary64 degrees.
Measures terminal/continuation incidence, directed tangent agreement and line length.
"""
from decimal import Decimal,localcontext
from pathlib import Path
import hashlib,json,runpy,sys
helpers=runpy.run_path('verification/coordinator/m34-arc-incidence.py')
D=Decimal.from_float;point=helpers['vector'];sub=helpers['sub'];norm=helpers['norm'];trig=helpers['trig'];arcpoint=helpers['actual_point']
suffix=sys.argv[1] if len(sys.argv)>1 else 'initial'
prefix=sys.argv[2] if len(sys.argv)>2 else 'm36-continuation'
p=Path(f'verification/coordinator/{prefix}-actuals-{suffix}.log');rows=json.loads(p.read_text())
fixtures=json.loads(Path('verification/coordinator/m36-continuation-oracles.json').read_text());sources={s['id']:s for s in fixtures['sources']}
counts={'lineEndpoints':0,'lineLengths':0,'arcEndpoints':0,'arcEndpointIncidences':0,'directedArcTangents':0};errors=[];maximum={k:Decimal(0) for k in counts}
def check(kind,error):
 maximum[kind]=max(maximum[kind],error);assert error<Decimal(2)**-24,(kind,str(error));counts[kind]+=1
with localcontext() as ctx:
 ctx.prec=120
 for row in rows:
  try:
   if row['kind']=='line':
    s=row['source'];actual=row['actual'];length=D(s['expectedLineLength']);delta=sub(point(actual['end']),point(actual['start']))
    check('lineEndpoints',norm(sub(point(actual['end']),point(s['expectedLineEnd'])))/length)
    check('lineLengths',abs(norm(delta)/length-1))
   else:
    arc=row['actual']['arc'];cw=row['actual']['signedSweep']<0;scale=D(row['expected']['localScale']);c=point(arc['center']);r=D(arc['radius'])
    a,b=arcpoint(arc,Decimal(int(cw))),arcpoint(arc,Decimal(int(not cw)))
    for actual,wanted in [(a,row['start']),(b,row['end'])]:
     check('arcEndpoints',norm(sub(actual,point(wanted)))/scale)
     check('arcEndpointIncidences',abs(norm(sub(point(wanted),c))-r)/scale)
    co,si=trig(D(arc['startAngle'])+(D(arc['sweepAngle']) if cw else Decimal(0)));actual=(si,-co) if cw else (-si,co)
    expected=point(sources[row['sourceId']]['expectedTangent']);cross=actual[0]*expected[1]-actual[1]*expected[0];dot=actual[0]*expected[0]+actual[1]*expected[1]
    assert dot>0,'opposed tangent';check('directedArcTangents',abs(cross)/norm(expected))
  except Exception as error:errors.append({'id':row['id'],'error':str(error)})
report={'schemaVersion':1,'method':__doc__,'passed':counts,'failed':len(errors),'failures':errors,'maxNormalizedErrors':{k:str(v) for k,v in maximum.items()},'input':str(p),'inputSha256':hashlib.sha256(p.read_bytes()).hexdigest()}
Path(f'verification/coordinator/{prefix}-incidence-{suffix}.json').write_text(json.dumps(report,indent=2)+'\n');print(json.dumps({**report,'failures':errors[:20]},indent=2));sys.exit(bool(errors))
