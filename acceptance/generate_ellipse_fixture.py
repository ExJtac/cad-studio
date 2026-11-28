import ezdxf
p=ezdxf.new('R2007');p.units=4;p.layers.new('Curves',dxfattribs={'color':3})
p.modelspace().add_ellipse((2,3),major_axis=(6,8),ratio=.5,start_param=5.5,end_param=.8,dxfattribs={'layer':'Curves'})
p.modelspace().add_ellipse((20,0),major_axis=(10,0),ratio=.1,dxfattribs={'layer':'Curves'})
p.saveas('acceptance/fixtures/ezdxf-ellipse.dxf')
print('ezdxf fixture: rotated wrapped partial and full 10:1 ellipse')
