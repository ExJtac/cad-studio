import math
import ezdxf
entities=list(ezdxf.readfile('verification/m35-endpoint.dxf').modelspace())
assert len(entities)==2 and all(e.dxftype()=='ARC' for e in entities)
a,b=entities
assert tuple(a.dxf.center)==(3,-4,0) and math.isclose(a.dxf.radius,5,abs_tol=1e-12)
assert math.isclose(a.dxf.start_angle,126.86989764584402,abs_tol=1e-9) and math.isclose(a.dxf.end_angle,53.13010235415598,abs_tol=1e-9)
assert tuple(b.dxf.center)==(23,-3,0) and math.isclose(b.dxf.radius,3*math.sqrt(2),abs_tol=1e-12)
assert math.isclose(b.dxf.start_angle,45,abs_tol=1e-9) and math.isclose(b.dxf.end_angle,135,abs_tol=1e-9)
print('PASS ezdxf signed-radius major and clockwise directed-tangent canonical facts')
