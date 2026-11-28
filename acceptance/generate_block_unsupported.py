import ezdxf
p=ezdxf.new('R2007');p.units=4
b=p.blocks.new('Good');b.add_line((0,0),(1,0))
p.modelspace().add_blockref('Good',(0,0));p.modelspace().add_blockref('Good',(5,0),dxfattribs={'xscale':2,'yscale':3})
bad=p.blocks.new('Bad');bad.add_line((0,0),(1,0));bad.add_spline([(0,0),(1,2),(2,0),(3,1)])
p.modelspace().add_blockref('Bad',(10,0));nested=p.blocks.new('Nested');nested.add_blockref('Good',(0,0));p.modelspace().add_blockref('Nested',(15,0));p.modelspace().add_line((20,0),(21,0))
p.saveas('acceptance/fixtures/ezdxf-block-spline.dxf')
print('ezdxf fixture Good uniform and nonuniform INSERT; Bad contains unsupported spline, plus independent LINE')
