"""Nominal analytic circles with irrational support directions; not exact-input oracles."""
from pathlib import Path
import math,json
p=lambda x,y:{'x':x,'y':y}
records=[]
for label,k,offset in [('base',1,0),('translated',1,1e6),('small',2**-200,0),('large',2**200,0)]:
 center=p(offset+2*k,-offset+3*k);r=4*k
 for kinds in ['LLL','LLC','LCC','CCC','CCE','CCI','CEI']:
  operands=[]
  for i,kind in enumerate(kinds):
   angle=math.radians([17,79,151][i]);nx,ny=math.cos(angle),math.sin(angle);touch=p(center['x']+r*nx,center['y']+r*ny)
   if kind=='L':source={'kind':'line','start':p(touch['x']-10*k*ny,touch['y']+10*k*nx),'end':p(touch['x']+10*k*ny,touch['y']-10*k*nx)}
   else:
    sr=(7 if kind=='E' else 1+i*.25)*k
    distance=-(sr-r) if kind=='E' else (r-sr if kind=='I' else r+sr)
    source={'kind':'circle','center':p(center['x']+distance*nx,center['y']+distance*ny),'radius':sr}
   operands.append({'source':source,'pick':touch})
  records.append({'id':kinds+'-'+label,'operands':operands,'expected':{'center':center,'radius':r,'contacts':[o['pick'] for o in operands]}})
report={'schemaVersion':1,'scope':'Nominal analytic target circles; authored binary64 supports are rounded from trigonometric directions17/79/151degrees, so expected target is approximate. Exercises genuine irrational line lengths and all containment directions; exact Fraction corpus remains separate.','cases':records}
Path(__file__).with_suffix('.json').write_text(json.dumps(report,indent=2)+'\n')
print('Saved',len(records),'nominal irrational-support controls')
