import ezdxf
p=ezdxf.new('R2007');p.units=4
p.layers.new('Parts',dxfattribs={'color':3});p.layers.new('Use',dxfattribs={'color':1})
b=p.blocks.new(name='Valve',base_point=(10,20,0));b.add_line((10,20),(12,20),dxfattribs={'layer':'0'});b.add_circle((10,21),.5,dxfattribs={'layer':'Parts'})
p.modelspace().add_blockref('Valve',(100,200),dxfattribs={'layer':'Use','rotation':90,'xscale':2,'yscale':2,'zscale':2})
p.modelspace().add_blockref('Valve',(0,0),dxfattribs={'layer':'Use'})
p.saveas('acceptance/fixtures/ezdxf-block.dxf')
print('ezdxf R2007 fixture: shared Valve base(10,20), line layer0, circle Parts, two Use instances')
