import math
import ezdxf
items=list(ezdxf.readfile('verification/m38-direction-radius.dxf').modelspace())
assert len(items)==2 and all(e.dxftype()=='LWPOLYLINE' and not e.closed for e in items)
a,b=[list(e.get_points('xyb')) for e in items]
assert [(x,y) for x,y,_ in a]==[(0,0),(6,0)]
assert [(x,y) for x,y,_ in b]==[(20,0),(26,0)]
assert math.isclose(a[0][2],-(math.sqrt(2)-1),abs_tol=1e-12)
assert math.isclose(b[0][2],-3,abs_tol=1e-12)
for vertices,expected in [(a,3*math.sqrt(2)),(b,5)]:
    x1,y1,bulge=vertices[0];x2,y2,_=vertices[1]
    radius=math.hypot(x2-x1,y2-y1)*(1+bulge*bulge)/(4*abs(bulge))
    assert math.isclose(radius,expected,abs_tol=1e-12)
print('PASS ezdxf directed minor and clockwise major radius signed bulges and radii')
