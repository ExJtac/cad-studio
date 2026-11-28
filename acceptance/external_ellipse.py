import math,ezdxf
p=ezdxf.readfile('verification/ellipse-control.dxf');es=list(p.modelspace());assert len(es)==2 and all(e.dxftype()=='ELLIPSE' for e in es)
e,full=es;assert tuple(e.dxf.center)==(2,3,0) and tuple(e.dxf.major_axis)==(6,8,0) and e.dxf.ratio==.5 and e.dxf.layer=='Curves'
assert math.isclose(e.dxf.start_param,5.5,abs_tol=1e-9) and math.isclose(e.dxf.end_param%(2*math.pi),.8,abs_tol=1e-9)
assert tuple(full.dxf.center)==(20,0,0) and tuple(full.dxf.major_axis)==(10,0,0) and full.dxf.ratio==.1
print('ezdxf confirms relative major axes, ratios, wrapped radians and full ELLIPSE')
q=ezdxf.readfile('verification/ellipse-block-control.dxf');refs=list(q.modelspace().query('INSERT'));assert len(refs)==1 and refs[0].dxf.name=='Oval';b=q.blocks.get('Oval');assert tuple(b.base_point)==(5,7,0);members=list(b);assert len(members)==1 and members[0].dxftype()=='ELLIPSE'
print('ezdxf confirms genuine Oval BLOCK/INSERT retaining ELLIPSE member')
