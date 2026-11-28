import ezdxf
p=ezdxf.readfile('verification/bulge-control.dxf');es=list(p.modelspace());assert len(es)==2
assert es[0].closed and not es[1].closed
assert [v[-1] for v in es[0].get_points()] == [.5,-.25,2,-1]
assert [v[-1] for v in es[1].get_points()] == [1,.75]
assert all(e.dxf.layer=='Curved' for e in es)
print('ezdxf independently confirms signed, major, closing and dormant bulges, closure and layer')
