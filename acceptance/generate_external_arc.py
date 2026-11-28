import ezdxf
p=ezdxf.new('R2007');p.units=4
p.layers.new('Curves',dxfattribs={'color':3})
p.modelspace().add_arc((5,-2),7.5,350,30,dxfattribs={'layer':'Curves'})
p.saveas('verification/external-source-arc.dxf')
print('Created ezdxf ARC input: center (5,-2), radius 7.5, start 350°, end 30°, layer Curves, mm')
