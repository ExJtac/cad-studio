import ezdxf
p=ezdxf.readfile('verification/offset-control.dxf');es=list(p.modelspace());assert len(es)==3
expected=[[(0,0),(10,0),(10,10)],[(0,2),(8,2),(8,10)],[(0,-2),(12,-2),(12,10)]]
actual=[]
for entity in es:
 assert entity.dxftype()=='LWPOLYLINE' and entity.dxf.layer=='Trade' and not entity.closed
 actual.append([(x,y) for x,y,*_ in entity.get_points()])
assert sorted(actual)==sorted(expected)
print('ezdxf confirms source and both one-sided open L polylines and Trade layer')
