import ezdxf,math
p=ezdxf.readfile('verification/explode-control.dxf');es=list(p.modelspace());assert len(es)==3 and all(e.dxftype()=='ARC' for e in es)
a,b,c=es
for entity,center,radius,start,end in [(a,(5,0,0),5,180,0),(b,(15,0,0),5,0,180),(c,(25,-5,0),5*math.sqrt(2),135,45)]:
 assert all(math.isclose(x,y,abs_tol=1e-8) for x,y in zip(entity.dxf.center,center))
 assert math.isclose(entity.dxf.radius,radius,abs_tol=1e-8)
 assert math.isclose(entity.dxf.start_angle,start,abs_tol=1e-8) and math.isclose(entity.dxf.end_angle,end,abs_tol=1e-8)
print('ezdxf confirms three standalone ARC centers, radii and canonical angle facts')
