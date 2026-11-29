import math
import ezdxf
entities = list(ezdxf.readfile('verification/m32-three-tangent.dxf').modelspace())
assert len(entities) == 1 and entities[0].dxftype() == 'CIRCLE'
assert tuple(entities[0].dxf.center) == (1, 1, 0)
assert math.isclose(entities[0].dxf.radius, 1, abs_tol=1e-12)
print('PASS independent ezdxf three-tangent circle center and radius')
