"""Validate CAD Studio DXF output with independent ezdxf BLOCK/INSERT reader."""
import math
import ezdxf
p = ezdxf.readfile('verification/nested-block-control.dxf')
top, = p.modelspace().query('INSERT')
assert top.dxf.name == 'OuterB' and top.dxf.layer == 'Furniture'
outer = p.blocks.get('OuterB')
assert tuple(outer.base_point) == (5, 7, 0)
nested, = list(outer)
assert nested.dxftype() == 'INSERT' and nested.dxf.name == 'InnerA'
assert tuple(nested.dxf.insert) == (8, 11, 0)
assert nested.dxf.rotation == 90 and nested.dxf.xscale == nested.dxf.yscale == 2
inner = p.blocks.get('InnerA')
assert tuple(inner.base_point) == (10, 20, 0)
line, circle = list(inner)
assert line.dxftype() == 'LINE' and circle.dxftype() == 'CIRCLE'
assert line.dxf.layer == '0' and circle.dxf.layer == 'Fixtures'
composed, = top.virtual_entities()
assert all(math.isclose(v, e, abs_tol=1e-9) for v,e in zip(composed.dxf.insert,(88,209,0)))
worldline, worldcircle = composed.virtual_entities()
assert all(math.isclose(v,e,abs_tol=1e-9) for v,e in zip(worldline.dxf.end,(76,209,0)))
assert math.isclose(worldcircle.dxf.radius,3,abs_tol=1e-9)
print('ezdxf confirms genuine nested BLOCK/INSERT structure and composed world geometry')
