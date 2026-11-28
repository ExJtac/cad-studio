import ezdxf
p=ezdxf.readfile('verification/block-control.dxf');refs=list(p.modelspace().query('INSERT'));assert len(refs)==2
assert all(e.dxf.name=='Valve' for e in refs)
b=p.blocks.get('Valve');assert tuple(b.base_point)==(10,20,0)
members=list(b);assert [e.dxftype() for e in members]==['LINE','CIRCLE']
line,circle=members;assert line.dxf.layer=='0' and tuple(line.dxf.start)==(10,20,0) and tuple(line.dxf.end)==(12,20,0)
assert circle.dxf.layer=='Parts' and tuple(circle.dxf.center)==(10,21,0) and circle.dxf.radius==.5
instance=next(e for e in refs if e.dxf.insert.x==100);assert tuple(instance.dxf.insert)==(100,200,0) and instance.dxf.rotation==90
assert instance.dxf.xscale==2 and instance.dxf.yscale==2 and instance.dxf.zscale==2 and instance.dxf.layer=='Use'
print('ezdxf confirms shared Valve BLOCK base/members/layers and two INSERT references with transform')
q=ezdxf.readfile('verification/block-unsupported.dxf');assert not list(q.modelspace().query('INSERT'))
assert 'Bad' not in q.blocks
print('ezdxf confirms unsupported definition and dependent INSERT are both omitted')
