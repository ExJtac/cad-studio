from pathlib import Path
import sys
from collections import Counter
import ezdxf
for path in sorted(Path(sys.argv[1]).glob('*.dxf')):
 try:
  d=ezdxf.readfile(path); model=list(d.modelspace()); blocks=[b for b in d.blocks if not b.name.startswith('*')]; allb=[e for b in blocks for e in b]; c=Counter(e.dxftype() for e in model); bc=Counter(e.dxftype() for e in allb)
  ins=[e for e in model+allb if e.dxftype()=='INSERT'];neg=[e for e in ins if e.dxf.get('xscale',1)*e.dxf.get('yscale',1)<0];bulges=[]
  for e in model+allb:
   if e.dxftype()=='LWPOLYLINE':bulges.extend(float(v[4]) for v in e.get_points('xyseb') if v[4])
   if e.dxftype()=='POLYLINE':bulges.extend(v.dxf.get('bulge',0) for v in e.vertices if v.dxf.get('bulge',0))
  print(path.name,'model',dict(c),'blocks',len(blocks),'block types',dict(bc),'inserts',len(ins),'negative',len(neg),'bulges',sorted(set(bulges))[:12]);
  for e in ins[:5]: print('  INSERT',e.dxf.handle,e.dxf.owner,e.dxf.name,tuple(e.dxf.insert),e.dxf.get('xscale',1),e.dxf.get('yscale',1),e.dxf.get('rotation',0))
 except Exception as e:print(path.name,'ERROR',repr(e))
