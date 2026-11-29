import math
import ezdxf
entities = list(ezdxf.readfile('verification/m33-rectangle.dxf').modelspace())
assert len(entities) == 2 and all(e.dxftype() == 'LWPOLYLINE' and e.closed for e in entities)
a,b = [list(e.get_points('xyb')) for e in entities]
assert len(a) == 6 and sum(abs(v[2]) > 0 for v in a) == 4
assert all(math.isclose(abs(v[2]), math.sqrt(2)-1, abs_tol=1e-12) for v in a if v[2])
assert len(b) == 8 and all(v[2] == 0 for v in b)
assert math.isclose(min(v[0] for v in b), 20, abs_tol=1e-12)
assert math.isclose(max(v[0] for v in b), 30, abs_tol=1e-12)
assert math.isclose(max(v[1] for v in b), 8.4, abs_tol=1e-12)
print('PASS ezdxf closed rounded/chamfered LWPOLYLINE, quarter bulges and axis dimensions')
