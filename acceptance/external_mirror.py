import ezdxf
p=ezdxf.readfile('verification/mirror-control.dxf');es=list(p.modelspace());assert len(es)==2
assert all(e.dxftype()=='LINE' and e.dxf.layer=='Trade' for e in es)
points={(tuple(e.dxf.start),tuple(e.dxf.end)) for e in es}
assert points=={((1,2,0),(3,4,0)),((-1,2,0),(-3,4,0))}
print('ezdxf confirms source and y-axis mirrored LINE coordinates and layer')
q=ezdxf.readfile('verification/mirror-curves-control.dxf');entities=list(q.modelspace());arcs=[e for e in entities if e.dxftype()=='ARC'];polys=[e for e in entities if e.dxftype()=='LWPOLYLINE'];assert len(arcs)==2 and len(polys)==2
reflected=next(e for e in arcs if e.dxf.center.x<0);assert tuple(reflected.dxf.center)==(-2,3,0) and reflected.dxf.radius==5 and reflected.dxf.start_angle==120 and reflected.dxf.end_angle==160
poly=next(e for e in polys if list(e.get_points('xyb'))[0][0]<0);assert [(x,y,b) for x,y,b in poly.get_points('xyb')]==[(-1,2,-1),(-11,2,2),(-11,12,-.75)] and not poly.closed
print('ezdxf confirms reflected ARC angles and all signed/dormant polyline bulges')
