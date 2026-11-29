import math
import ezdxf

entities = list(ezdxf.readfile('verification/m30-circle.dxf').modelspace())
assert len(entities) == 2 and all(entity.dxftype() == 'CIRCLE' for entity in entities)
for entity, center, radius in zip(entities, [(0, 0, 0), (22, 1.5, 0)], [5, 2.5]):
    assert tuple(entity.dxf.center) == center
    assert math.isclose(entity.dxf.radius, radius, abs_tol=1e-12)
print('PASS independent ezdxf centers and radii for diameter and three-point circles')
