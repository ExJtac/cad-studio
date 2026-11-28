"""Independent ezdxf control for the input fixture and composed transform."""
import math
import ezdxf

p = ezdxf.readfile('acceptance/fixtures/ezdxf-nested-forward.dxf')
ref, = p.modelspace().query('INSERT')
inner, = ref.virtual_entities()
assert inner.dxftype() == 'INSERT' and inner.dxf.name == 'InnerA'
assert math.isclose(inner.dxf.insert.x, 88, abs_tol=1e-10)
assert math.isclose(inner.dxf.insert.y, 209, abs_tol=1e-10)
assert math.isclose(inner.dxf.rotation, 180, abs_tol=1e-10)
assert inner.dxf.xscale == inner.dxf.yscale == 6
line, circle = inner.virtual_entities()
def point(actual, expected):
    assert all(math.isclose(x, y, abs_tol=1e-10) for x, y in zip(actual, expected))
point(line.dxf.start, (88, 209, 0))
point(line.dxf.end, (76, 209, 0))
point(circle.dxf.center, (88, 203, 0))
assert circle.dxf.radius == 3 and line.dxf.layer == '0' and circle.dxf.layer == 'Fixtures'
assert ref.dxf.layer == 'Furniture'
q = ezdxf.readfile('acceptance/fixtures/ezdxf-nested-unsupported.dxf')
assert [r.dxf.name for r in q.modelspace().query('INSERT')] == ['Dependent', 'Dependent', 'Independent']
assert list(q.blocks.get('UnsupportedLeaf'))[0].dxftype() == 'SPLINE'
print('ezdxf independently confirms nested transforms, member layers and unsupported fixture dependencies')
