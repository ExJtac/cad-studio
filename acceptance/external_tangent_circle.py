import math
import ezdxf
entities = list(ezdxf.readfile('verification/m31-tangent.dxf').modelspace())
assert len(entities) == 1 and entities[0].dxftype() == 'CIRCLE'
assert tuple(entities[0].dxf.center) == (2, 2, 0)
assert math.isclose(entities[0].dxf.radius, 2, abs_tol=1e-12)
print('PASS independent ezdxf TTR circle center and radius')
