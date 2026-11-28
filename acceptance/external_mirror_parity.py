import ezdxf
p=ezdxf.readfile('verification/m20-mirror-control.dxf')
assert p.header['$MIRRTEXT']==1
refs=list(p.modelspace().query('INSERT'))
assert [(e.dxf.xscale,e.dxf.yscale,e.dxf.rotation) for e in refs]==[(2,2,30),(2,-2,210),(2,-2,30),(2,2,210)]
texts=list(p.modelspace().query('TEXT'))
assert [(e.dxf.text_generation_flag,e.dxf.rotation) for e in texts]==[(0,0),(4,180),(4,0),(0,180)]
assert all(e.dxf.text=='F' for e in texts)
b=p.blocks.get('Asymmetric');assert {e.dxftype() for e in b}=={'LINE','TEXT','ARC','ELLIPSE'}
print('ezdxf confirms MIRRTEXT, normalized signed INSERT transforms, TEXT orientation flags and complete block members')
