import math
import ezdxf
items=list(ezdxf.readfile('verification/m36-path.dxf').modelspace())
assert [e.dxftype() for e in items]==['LINE','ARC','LINE']
a=items[1];assert tuple(a.dxf.center)==(10,-5,0) and a.dxf.radius==5
assert math.isclose(a.dxf.start_angle%360,0,abs_tol=1e-10) and math.isclose(a.dxf.end_angle%360,90,abs_tol=1e-10)
assert tuple(items[2].dxf.start)==(15,-5,0) and tuple(items[2].dxf.end)==(15,-9,0)
print('PASS ezdxf canonical CW arc locus and logical terminal tangent line')
