import ezdxf
p=ezdxf.new('R2007');p.units=4
p.modelspace().add_text('  Café  ',dxfattribs={'insert':(2,-3,0),'height':10,'rotation':90})
p.saveas('acceptance/fixtures/ezdxf-text.dxf')
print('Created independent DXF TEXT: exact leading/trailing spaces, Unicode, position, height and rotation')
