import ezdxf
p=ezdxf.readfile('verification/arc-control.dxf')
e=list(p.modelspace())[0]
assert e.dxftype()=='ARC'
assert tuple(e.dxf.center)==(0,0,0) and e.dxf.radius==10
assert e.dxf.start_angle==350 and e.dxf.end_angle==30
print('ezdxf independently confirms ARC center (0,0), radius 10, CCW start 350 and end 30 degrees')
