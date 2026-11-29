"""Independent nominal rectangle outlines; Decimal evaluates exact stored-number area later.
No CAD Studio imports. Rotated expectations use Python libm, not application angle code.
"""
from pathlib import Path
import json, math
from datetime import datetime, timezone

cases=[]
treatments=[('sharp',10,8,{'kind':'sharp'}),('fillet',10,8,{'kind':'fillet','radius':1}),('capsule',10,8,{'kind':'fillet','radius':4}),('circle',8,8,{'kind':'fillet','radius':4}),('chamfer',10,8,{'kind':'chamfer','x':1,'y':2}),('chamfer_x_touch',10,8,{'kind':'chamfer','x':5,'y':2}),('chamfer_y_touch',10,8,{'kind':'chamfer','x':1,'y':4}),('diamond',10,8,{'kind':'chamfer','x':5,'y':4}),('zero_fillet',10,8,{'kind':'fillet','radius':0}),('zero_x',10,8,{'kind':'chamfer','x':0,'y':100}),('zero_y',10,8,{'kind':'chamfer','x':100,'y':0})]

def outline(length,width,corner):
    if corner['kind']=='fillet': dx=dy=corner['radius']; b=math.sqrt(2)-1
    elif corner['kind']=='chamfer': dx=corner['x'];dy=corner['y'];b=0
    else: dx=dy=b=0
    if dx==0 or dy==0:
        return [[0,0,0],[length,0,0],[length,width,0],[0,width,0]],length*width
    result=[[0,dy,b],[dx,0,0],[length-dx,0,b],[length,dy,0],[length,width-dy,b],[length-dx,width,0],[dx,width,b],[0,width-dy,0]]
    # Exact local equalities only. On a zero line, use its successor's outgoing bulge.
    while True:
        duplicate=next((i for i,p in enumerate(result) if p[:2]==result[(i+1)%len(result)][:2]),None)
        if duplicate is None: break
        assert result[duplicate][2]==0
        result.pop(duplicate)
    removed=(4-math.pi)*dx*dx if corner['kind']=='fillet' else 2*dx*dy
    return result,length*width-removed

for label,L,W,c in treatments:
 for angle in [0,30,45,90,137,270]:
  for sx,sy in [(1,1),(1,-1),(-1,1),(-1,-1)]:
   for scale,origin,tag in [(1,[0,0],'unit'),(2.0**-200,[0,0],'tiny'),(2.0**200,[0,0],'huge'),(1,[1e6,-2e6],'translated')]:
    corner={k:(v*scale if k!='kind' else v) for k,v in c.items()}
    length,width=L*scale,W*scale
    radians=math.radians(angle)
    co,si=math.cos(radians),math.sin(radians)
    if angle%90==0: co,si=[(1,0),(0,1),(-1,0),(0,-1)][(angle//90)%4]
    vertices,area=outline(length,width,corner)
    expected=[{'point':{'x':origin[0]+sx*x*co-sy*y*si,'y':origin[1]+sx*x*si+sy*y*co},'bulge':b*sx*sy} for x,y,b in vertices]
    common={'first':{'x':origin[0],'y':origin[1]},'rotation':angle,'signs':[sx,sy],'corner':corner}
    expected_data={'vertices':expected,'length':length,'width':width,'area':area,'signedArea':area*sx*sy,'localFeature':min([length,width]+([corner['radius']] if corner['kind']=='fillet' and corner['radius'] else [corner['x'],corner['y']] if corner['kind']=='chamfer' and corner['x'] and corner['y'] else [])),'vertexCount':len(vertices),'arcCount':sum(v['bulge']!=0 for v in expected)}
    cases.append({'id':f'{label}_{angle}_{sx}_{sy}_{tag}_dimensions','input':dict(common,method='dimensions',length=length,width=width),'expected':expected_data})
    if label in ['sharp','fillet','chamfer']:
     for known in ['length','width']:
      cases.append({'id':f'{label}_{angle}_{sx}_{sy}_{tag}_area_{known}','input':dict(common,method='area',area=area,known=known,side=length if known=='length' else width),'expected':expected_data})
     opposite={'x':origin[0]+sx*length*co-sy*width*si,'y':origin[1]+sx*length*si+sy*width*co}
     cases.append({'id':f'{label}_{angle}_{sx}_{sy}_{tag}_corners','input':dict(common,method='corners',opposite=opposite),'expected':expected_data})
path=Path('verification/coordinator/m33-rectangle-oracles.json')
header={'schemaVersion':1,'createdAt':datetime.now(timezone.utc).isoformat(),'method':'Independent nominal local outlines, analytic removed area and Python libm rotation; binary64 input/output expectations compared with local-feature tolerances, not claimed exact trigonometric oracle.'}
path.write_text(json.dumps(header,indent=2)[:-2]+',\n  \"cases\": [\n'+',\n'.join('    '+json.dumps(case,separators=(',',':')) for case in cases)+'\n  ]\n}\n')
print(json.dumps({'cases':len(cases),'output':str(path)}))
