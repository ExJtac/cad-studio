import os
import sys
from pathlib import Path
import ezdxf

out = Path(os.environ['CAD_OUTPUT_DIR']).resolve()
if out == Path.cwd() or Path.cwd() in out.parents:
    raise ValueError('CAD_OUTPUT_DIR must be outside the checkout')
if '--check-offset' in sys.argv or '--check-through' in sys.argv:
    import math
    filename = 'm48-through.dxf' if '--check-through' in sys.argv else 'm47-offset.dxf'
    items=[e for e in ezdxf.readfile(out / filename).modelspace() if e.dxftype()=='LWPOLYLINE']
    assert len(items)==2
    paths=[list(e.get_points('xyseb')) for e in items]
    result=next(path for path in paths if math.isclose(path[0][1],2,abs_tol=1e-9))
    assert all(math.isclose(x,y,abs_tol=1e-9) for x,y in zip(result[1][:2],(10,2)))
    assert tuple(result[0][2:4])==(2,4) and tuple(result[1][2:4])==(6,8) and tuple(result[2][2:4])==(3,7)
    assert math.isclose(result[1][4],math.sqrt(2)-1,abs_tol=1e-10) and result[2][4]==.5
    print('PASS ezdxf editable offset arc and width provenance')
    sys.exit()
if '--check-extend' in sys.argv:
    import math
    items=[e for e in ezdxf.readfile(out / 'm46-extend.dxf').modelspace() if e.dxftype()=='LWPOLYLINE']
    assert len(items)==2
    a,b=[list(e.get_points('xyseb')) for e in items]
    assert tuple(a[0][2:4])==(2,8) and tuple(a[1][2:])==(7,9,.5)
    assert math.isclose(a[1][0],15,abs_tol=1e-9)
    assert all(math.isclose(x,y,abs_tol=1e-9) for x,y in zip(b[0][2:],(2,14/3,1/math.sqrt(3))))
    assert math.isclose(b[1][0],-2.5,abs_tol=1e-9)
    print('PASS ezdxf Extend taper, dormant fields and signed bulge')
    sys.exit()
if '--check-trim' in sys.argv:
    import math
    items=[e for e in ezdxf.readfile(out / 'm45-trim.dxf').modelspace() if e.dxftype()=='LWPOLYLINE']
    assert len(items)==4
    rows=[list(e.get_points('xyseb')) for e in items]
    for row,expected in zip(rows,[(2,2.8),(5.2,6),(2,2.5),(3.5,4)]):
        assert all(math.isclose(x,y,abs_tol=1e-8) for x,y in zip(row[0][2:4],expected)),(row,expected)
    for row in rows[2:]: assert math.isclose(row[0][4],math.tan(math.pi/32),abs_tol=1e-8)
    print('PASS ezdxf Trim fragments width pairs and sliced bulges')
    sys.exit()
if '--check-join' in sys.argv:
    import math
    items=list(ezdxf.readfile(out / 'm44-joined.dxf').modelspace())
    assert len(items)==1 and items[0].dxftype()=='LWPOLYLINE'
    rows=list(items[0].get_points('xyseb'))
    assert len(rows)==3
    assert tuple(rows[0][2:4])==(2,6)
    assert tuple(rows[1][2:4])==(4,8)
    assert math.isclose(rows[1][4],1,abs_tol=1e-12)
    print('PASS ezdxf joined reversed curved width and signed bulge')
    sys.exit()
if '--check-break' in sys.argv:
    import math
    items=list(ezdxf.readfile(out / 'm43-fragments.dxf').modelspace())
    assert len(items)==4 and all(item.dxftype()=='LWPOLYLINE' for item in items)
    rows=[list(item.get_points('xyseb')) for item in items]
    for actual,expected in zip([(r[0][2],r[0][3]) for r in rows],[(2,2.8),(5.2,6),(2,2.5),(3.5,4)]):
        assert all(math.isclose(x,y,abs_tol=1e-8) for x,y in zip(actual,expected)),(actual,expected)
    for row in rows[2:]: assert math.isclose(row[0][4],math.tan(math.pi/32),abs_tol=1e-8)
    print('PASS ezdxf Break fragments widths and sliced bulges')
    sys.exit()
if '--check' in sys.argv:
    items = list(ezdxf.readfile(out / 'm41-export.dxf').modelspace())
    assert len(items) == 3
    assert [tuple(v[2:4]) for v in items[0].get_points('xyseb')] == [(2, 2), (2, 2)]
    assert [tuple(v[2:4]) for v in items[1].get_points('xyseb')] == [(2, 6), (4, 8), (1, 3)]
    assert items[1].closed
    assert tuple(items[2].get_points('xyseb')[0][2:]) == (2, 2, 1)
    print('PASS ezdxf export widths and closing pair')
    sys.exit()
doc = ezdxf.new('R2010')
space = doc.modelspace()
space.add_lwpolyline([(0,0),(10,0)], dxfattribs={'const_width':2})
space.add_lwpolyline([(0,10,2,6,0),(10,10,4,8,0),(10,20,1,3,0)], format='xyseb', close=True)
space.add_lwpolyline([(0,30,2,2,1),(10,30,0,0,0)], format='xyseb')
doc.saveas(out / 'm41-independent.dxf')
conflict = ezdxf.new('R2010')
c = conflict.modelspace().add_lwpolyline([(0,0,2,6,0),(10,0,0,0,0)],format='xyseb')
c.dxf.const_width = 3
conflict.modelspace().add_line((0,10),(10,10))
conflict.saveas(out / 'm41-conflict.dxf')
