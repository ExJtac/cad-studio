import math
import ezdxf
items=list(ezdxf.readfile('verification/m37-polyline.dxf').modelspace())
assert len(items)==2 and all(e.dxftype()=='LWPOLYLINE' for e in items)
a,b=items
assert not a.closed and b.closed
av=list(a.get_points('xyb'));bv=list(b.get_points('xyb'))
assert len(av)==4 and len(bv)==2
assert [(v[0],v[1]) for v in av]==[(0,0),(10,0),(15,-5),(15,-9)]
assert math.isclose(av[1][2],-(math.sqrt(2)-1),abs_tol=1e-12)
assert all(math.isclose(v[2],1,abs_tol=1e-12) for v in bv)
print('PASS ezdxf mixed signed bulge, exact vertices, and closed two-arc circle')
