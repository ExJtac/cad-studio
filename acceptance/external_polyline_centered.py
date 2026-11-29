import math
import ezdxf
items=list(ezdxf.readfile('verification/m39-centered.dxf').modelspace())
assert len(items)==2 and all(e.dxftype()=='LWPOLYLINE' and not e.closed for e in items)
a,b=[list(e.get_points('xyb')) for e in items]
for vertices,first,last,bulge in [(a,(10,0),(0,10),math.sqrt(2)-1),(b,(30,0),(20,10),-(1+math.sqrt(2)))]:
    assert len(vertices)==2
    for actual,expected in [(vertices[0][:2],first),(vertices[1][:2],last)]:
        assert all(math.isclose(x,y,abs_tol=1e-10) for x,y in zip(actual,expected))
    assert math.isclose(vertices[0][2],bulge,abs_tol=1e-10)
    x1,y1,k=vertices[0];x2,y2,_=vertices[1]
    assert math.isclose(math.hypot(x2-x1,y2-y1)*(1+k*k)/(4*abs(k)),10,abs_tol=1e-10)
print('PASS ezdxf centered ray and CW-major chord vertices, bulges and radius')
