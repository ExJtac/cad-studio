import ezdxf

d = ezdxf.readfile('verification/export-control.dxf')
assert d.header['$INSUNITS'] == 4
assert d.header['$CLAYER'] == 'Active'
assert d.layers.get('Survey').is_off()
assert d.layers.get('Survey').is_locked()
assert not d.layers.get('Active').is_off()
entities = list(d.modelspace())
assert [e.dxftype() for e in entities] == ['LINE','CIRCLE']
line,circle=entities
assert line.dxf.layer == 'Active'
assert tuple(line.dxf.start) == (-10.5,2.25,0.0)
assert tuple(line.dxf.end) == (20.0,32.75,0.0)
assert tuple(circle.dxf.center) == (5.5,-8.25,0.0)
assert circle.dxf.radius == 3.75
print('ezdxf',ezdxf.__version__,'validated units, active layer, hidden/locked state, LINE and CIRCLE geometry')
