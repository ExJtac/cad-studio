import json,sys,math
from pathlib import Path
from collections import Counter
import ezdxf
root=Path(sys.argv[1])
def indexed(rows,label):
 counts=Counter(key for key,_ in rows);dups={k:v for k,v in counts.items() if v>1};print(' ',label,'duplicate handles',dups);return dict(rows)
def report(name,scope):
 r=json.loads((root/(name+'.raw.json')).read_text());d=ezdxf.readfile(root/(name+'.dxf'))
 members=list(d.modelspace()) if scope=='model' else [e for b in d.blocks if b.name.lower() not in ('*model_space','*paper_space') for e in b]
 dx=indexed([(e.dxf.handle,(e.dxftype(),e.dxf.owner)) for e in members],'DXF');raw=indexed([(x['handle'],x) for x in r['rows'] if x['entity']],'raw');items=r['entities'] if scope=='model' else [e for b in r['blocks'] for e in b['entities'] if b['name'].lower() not in ('*model_space','*paper_space')];converted=indexed([(e['handle'],e) for e in items],'converter')
 common=set(dx)&set(raw);dxf_only=set(dx)-set(raw);lost=common-set(converted);either_mismatch=[h for h in common if dx[h][1] not in (raw[h].get('owner'),raw[h].get('explicitOwner'))];owner_disagreement=[h for h in common if raw[h].get('owner') and raw[h].get('explicitOwner') and raw[h]['owner']!=raw[h]['explicitOwner']]
 print(name,scope,'version',r['version']['hdr'],'DXF',len(dx),'raw intersection',len(common),'DXF-only',len(dxf_only),'raw-intersection absent converter',len(lost),'DXF-vs-either-owner mismatch',len(either_mismatch),'explicit-vs-derived owner disagreement',len(owner_disagreement),'stats',r['stats']);print('  DXF-only types',dict(Counter(dx[h][0] for h in dxf_only)));print('  raw-intersection converter-absent types',dict(Counter(dx[h][0] for h in lost)));print('  owner disagreement samples',[(h,raw[h].get('explicitOwner'),raw[h].get('owner')) for h in owner_disagreement[:5]])
for name in ['example_2000','example_2007','example_2018','2018_Dynblocks']:report(name,'model')
for name in ['example_2007','2018_Dynblocks']:report(name,'blocks')
print('\nSelected INSERT transform facts:')
for name,handles in [('example_2007',['190']),('2018_Dynblocks',['9D53','BFCC'])]:
 r=json.loads((root/(name+'.raw.json')).read_text());d=ezdxf.readfile(root/(name+'.dxf'));converted={e['handle']:e for b in r['blocks'] for e in b['entities']};converted.update({e['handle']:e for e in r['entities']})
 for handle in handles:
  x=d.entitydb[handle];y=converted[handle];assert x.dxftype()==y['type']=='INSERT';assert x.dxf.name==y['name'];assert x.dxf.owner==y['ownerBlockRecordSoftId'];assert abs(x.dxf.insert.x-y['insertionPoint']['x'])<1e-8;assert abs(x.dxf.insert.y-y['insertionPoint']['y'])<1e-8;assert x.dxf.get('xscale',1)==y['xScale'] and x.dxf.get('yscale',1)==y['yScale'] and x.dxf.get('zscale',1)==y['zScale'];assert math.isclose(math.radians(x.dxf.get('rotation',0)),y['rotation'],abs_tol=1e-10);print(name,handle,'owner',x.dxf.owner,'block',x.dxf.name,'position',tuple(x.dxf.insert),'scales',y['xScale'],y['yScale'],y['zScale'],'rotation radians',y['rotation'])
