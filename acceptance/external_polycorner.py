import math,ezdxf
from ezdxf.math import bulge_radius,bulge_to_arc
p=ezdxf.readfile('verification/polycorner-control.dxf');polys=list(p.modelspace());assert len(polys)==2
for name,e in zip(['shallow','quarter'],polys):
 assert e.dxftype()=='LWPOLYLINE'
 vertices=list(e.get_points('xyb'));i=next(i for i,v in enumerate(vertices) if v[2]!=0)
 start=vertices[i][:2];end=vertices[i+1][:2];bulge=vertices[i][2]
 radius=bulge_radius(start,end,bulge);assert math.isclose(radius,2,rel_tol=1e-9,abs_tol=1e-9),(name,radius)
 center,start_angle,end_angle,other_radius=bulge_to_arc(start,end,bulge);assert math.isclose(other_radius,2,rel_tol=1e-9,abs_tol=1e-9)
 print(f'ezdxf {name} bulge radius {radius:.12g}, arc radius {other_radius:.12g}')
