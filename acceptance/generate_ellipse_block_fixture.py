import math,ezdxf
p=ezdxf.new('R2007');p.units=4
b=p.blocks.new('Oval',base_point=(5,7,0));b.add_ellipse((7,9),major_axis=(4,0),ratio=.5,start_param=0,end_param=math.pi/2)
p.modelspace().add_blockref('Oval',(100,200),dxfattribs={'rotation':90,'xscale':2,'yscale':2,'zscale':2})
p.saveas('acceptance/fixtures/ezdxf-ellipse-block.dxf')
print('ezdxf fixture: nonzero-base shared block containing a quarter ellipse')
