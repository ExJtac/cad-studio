import math
import ezdxf
entities=list(ezdxf.readfile('verification/m34-arc.dxf').modelspace())
assert len(entities)==2 and all(e.dxftype()=='ARC' for e in entities)
for entity,center,start,end in zip(entities,[(0,0,0),(20,0,0)],[90,270],[0,0]):
    assert tuple(entity.dxf.center)==center
    assert math.isclose(entity.dxf.radius,10,abs_tol=1e-12)
    assert math.isclose(entity.dxf.start_angle%360,start,abs_tol=1e-10)
    assert math.isclose(entity.dxf.end_angle%360,end,abs_tol=1e-10)
print('PASS ezdxf canonical major and clockwise-input arc endpoints')
