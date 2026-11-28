"""Independent ezdxf R2007 INSERT parity and TEXT generation-flag controls."""
import ezdxf
p=ezdxf.new('R2007');p.units=4;p.header['$MIRRTEXT']=1
b=p.blocks.new('Asymmetric',base_point=(10,20));b.add_line((10,20),(14,21));b.add_text('Fg e\u0301',dxfattribs={'insert':(11,22),'height':2});b.add_arc((12,21),1,15,135);b.add_ellipse((12,22),major_axis=(2,1),ratio=.4,start_param=.3,end_param=2.2)
for i,(sx,sy) in enumerate(((2,2),(-2,2),(2,-2),(-2,-2))):
 p.modelspace().add_blockref('Asymmetric',(100+20*i,200),dxfattribs={'rotation':30,'xscale':sx,'yscale':sy,'zscale':2})
for i,flag in enumerate((0,2,4,6)):
 p.modelspace().add_text('F',dxfattribs={'insert':(20*i,0),'height':5,'text_generation_flag':flag})
p.saveas('acceptance/fixtures/ezdxf-mirror-parity.dxf')
print('R2007: four signed INSERT scale combinations, asymmetric F flags 0/2/4/6, MIRRTEXT 1')
