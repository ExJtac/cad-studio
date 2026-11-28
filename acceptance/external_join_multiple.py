import ezdxf
p=ezdxf.readfile('verification/join-multiple-control.dxf');es=list(p.modelspace());assert len(es)==1
e=es[0];assert e.dxftype()=='LWPOLYLINE' and not e.closed
assert [(x,y,b) for x,y,b in e.get_points('xyb')]==[(0,0,0),(10,0,-1),(20,0,0)]
print('ezdxf confirms source-less joined line/clockwise semicircle traversal and signed bulge')
