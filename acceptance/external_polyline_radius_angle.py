import math
import os
from pathlib import Path
output = Path(os.environ["CAD_OUTPUT_DIR"]).resolve()
if output == Path.cwd() or Path.cwd() in output.parents:
    raise ValueError("CAD_OUTPUT_DIR must be outside the checkout")
import ezdxf
items=list(ezdxf.readfile(output / 'm40-radius-angle.dxf').modelspace())
assert len(items)==2 and all(e.dxftype()=='LWPOLYLINE' and not e.closed for e in items)
a,b=[list(e.get_points('xyb')) for e in items]
for vertices,first,last,bulge in [(a,(10,0),(0,10),math.sqrt(2)-1),(b,(30,0),(20,10),-(1+math.sqrt(2)))]:
    assert len(vertices)==2
    for actual,expected in [(vertices[0][:2],first),(vertices[1][:2],last)]:
        assert all(math.isclose(x,y,abs_tol=1e-10) for x,y in zip(actual,expected))
    assert math.isclose(vertices[0][2],bulge,abs_tol=1e-10)
    x1,y1,k=vertices[0];x2,y2,_=vertices[1]
    assert math.isclose(math.hypot(x2-x1,y2-y1)*(1+k*k)/(4*abs(k)),10,abs_tol=1e-10)
print('PASS ezdxf radius-angle minor and CW-major vertices, bulges and radius')
