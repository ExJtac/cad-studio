import ezdxf
p=ezdxf.readfile('verification/corner-control.dxf');es=list(p.modelspace());a=next(x for x in es if x.dxftype()=='ARC')
assert tuple(a.dxf.center)==(8,2,0) and a.dxf.radius==2
assert a.dxf.start_angle==270 and a.dxf.end_angle==0
print('ezdxf confirms fillet ARC center (8,2), radius 2, CCW start 270°, end 0°')
