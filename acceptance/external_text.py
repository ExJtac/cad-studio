import ezdxf
p=ezdxf.readfile('verification/text-control.dxf');e=list(p.modelspace())[0]
assert e.dxftype()=='TEXT'
assert e.dxf.text=='  Café  '
assert tuple(e.dxf.insert)==(2,-3,0) and e.dxf.height==10 and e.dxf.rotation==90
print('ezdxf confirms exact TEXT whitespace, Unicode, insertion, cap height and rotation')
