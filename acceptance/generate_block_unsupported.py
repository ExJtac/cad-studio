import ezdxf
p=ezdxf.new('R2007');p.units=4
b=p.blocks.new('Good');b.add_line((0,0),(1,0))
p.modelspace().add_blockref('Good',(0,0));p.modelspace().add_blockref('Good',(5,0),dxfattribs={'xscale':2,'yscale':3})
bad=p.blocks.new('Bad');bad.add_line((0,0),(1,0));bad.add_ellipse((0,0),major_axis=(3,0),ratio=.5)
p.modelspace().add_blockref('Bad',(10,0));nested=p.blocks.new('Nested');nested.add_blockref('Good',(0,0));p.modelspace().add_blockref('Nested',(15,0));p.modelspace().add_line((20,0),(21,0))
p.saveas('acceptance/fixtures/ezdxf-block-unsupported.dxf')
print('ezdxf fixture Good uniform and nonuniform INSERT; Bad contains unsupported ellipse, plus independent LINE')
