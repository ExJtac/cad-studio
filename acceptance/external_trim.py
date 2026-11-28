import ezdxf,math
p=ezdxf.readfile('verification/trim-circle-control.dxf');a=list(p.modelspace())[0]
assert a.dxftype()=='ARC'
assert math.isclose(a.dxf.start_angle,53.13010235415598,abs_tol=1e-9)
assert math.isclose(a.dxf.end_angle,306.869897645844,abs_tol=1e-9)
print('ezdxf confirms trimmed circle ARC start 53.13010235415598°, end 306.869897645844°')
