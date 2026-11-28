import ezdxf
p=ezdxf.readfile('verification/join-control.dxf');es=list(p.modelspace());assert len(es)==1
e=es[0];assert e.dxftype()=='LWPOLYLINE' and e.dxf.layer=='Trade' and not e.closed
assert [(x,y,b) for x,y,b in e.get_points('xyb')]==[(0,0,0),(10,0,0),(20,0,1),(30,0,0)]
print('ezdxf confirms source-layer mixed line/semicircle chain with original traversal and bulge')
