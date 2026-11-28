import ezdxf
p=ezdxf.readfile('verification/break-control.dxf');e=list(p.modelspace())[0];assert e.dxftype()=='ARC'
assert tuple(e.dxf.center)==(0,0,0) and e.dxf.radius==10 and e.dxf.start_angle==90 and e.dxf.end_angle==0
print('ezdxf confirms circle BREAK complement ARC start 90°, end 0° CCW')
