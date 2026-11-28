import ezdxf
p=ezdxf.new('R2007');p.units=4
p.layers.new('Curved',dxfattribs={'color':3})
p.modelspace().add_lwpolyline([(0,0,0.5),(10,0,-0.25),(10,10,2.0),(0,10,-1.0)],format='xyb',close=True,dxfattribs={'layer':'Curved'})
p.modelspace().add_lwpolyline([(20,0,1.0),(30,0,0.75)],format='xyb',close=False,dxfattribs={'layer':'Curved'})
p.saveas('acceptance/fixtures/ezdxf-bulge.dxf')
print('ezdxf R2007 fixture: signed, major and closing bulges plus dormant open terminal bulge')
