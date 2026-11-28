"""Generate independent R2007 forward-reference and unsupported-dependency fixtures."""
import ezdxf

p = ezdxf.new('R2007')
p.units = 4
p.layers.new('Fixtures', dxfattribs={'color': 3})
p.layers.new('Furniture', dxfattribs={'color': 1})
# B is deliberately written before A: its INSERT is a forward BLOCK reference.
b = p.blocks.new(name='OuterB', base_point=(5, 7, 0))
b.add_blockref('InnerA', (8, 11), dxfattribs={
    'layer': '0', 'rotation': 90, 'xscale': 2, 'yscale': 2, 'zscale': 2,
})
a = p.blocks.new(name='InnerA', base_point=(10, 20, 0))
a.add_line((10, 20), (12, 20), dxfattribs={'layer': '0'})
a.add_circle((10, 21), .5, dxfattribs={'layer': 'Fixtures'})
p.modelspace().add_blockref('OuterB', (100, 200), dxfattribs={
    'layer': 'Furniture', 'rotation': 90, 'xscale': 3, 'yscale': 3, 'zscale': 3,
})
p.saveas('acceptance/fixtures/ezdxf-nested-forward.dxf')

q = ezdxf.new('R2007')
outer = q.blocks.new(name='Dependent')
outer.add_blockref('UnsupportedLeaf', (0, 0))
leaf = q.blocks.new(name='UnsupportedLeaf')
leaf.add_spline([(0, 0), (1, 2), (3, 0)])
valid = q.blocks.new(name='Independent')
valid.add_line((0, 0), (1, 0))
q.modelspace().add_blockref('Dependent', (0, 0))
q.modelspace().add_blockref('Dependent', (10, 0))
q.modelspace().add_blockref('Independent', (20, 0))
q.saveas('acceptance/fixtures/ezdxf-nested-unsupported.dxf')
print('Generated R2007 nested forward-reference and unsupported-dependency fixtures')

r = ezdxf.new('R2007')
i = r.blocks.new(name='InclinedInner', base_point=(10, 20))
i.add_line((10, 20), (14, 23))
o = r.blocks.new(name='InclinedOuter', base_point=(5, 7))
o.add_blockref('InclinedInner', (8, 11), dxfattribs={'rotation': 17.25, 'xscale': .75, 'yscale': .75, 'zscale': .75})
r.modelspace().add_blockref('InclinedOuter', (100, 200), dxfattribs={'rotation': 33.5, 'xscale': 1.25, 'yscale': 1.25, 'zscale': 1.25})
r.saveas('acceptance/fixtures/ezdxf-nested-inclined.dxf')
