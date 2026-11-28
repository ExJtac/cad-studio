from pathlib import Path

def pixels(path):
    data=Path(path).read_bytes(); header,raw=data.split(b'\n255\n',1)
    w,h=map(int,header.split()[-2:]); return {(i%w,i//w) for i,v in enumerate(raw) if v<128},(w,h)
counts={}
for name in ['short','major']:
    svg,sd=pixels(f'verification/arc-{name}-svg.pgm'); pdf,pd=pixels(f'verification/arc-{name}-pdf.pgm')
    assert svg and pdf and abs(sd[0]-pd[0])<=3 and abs(sd[1]-pd[1])<=3
    def nearby(a,b): return sum(any((x+dx,y+dy) in b for dx in range(-3,4) for dy in range(-3,4)) for x,y in a)/len(a)
    overlap=min(nearby(svg,pdf),nearby(pdf,svg))
    assert overlap>0.97,(name,overlap)
    counts[name]=len(pdf)
    print(f'{name}: SVG/PDF nearby-pixel agreement {overlap:.3f}; PDF dark pixels {len(pdf)}')
assert counts['major']>counts['short']*5,(counts)
print('Major arc is substantially longer than short arc; both output orientations agree.')

for representation in ['svg','pdf']:
    points,_=pixels(f'verification/arc-quadrant-{representation}.pgm')
    def ink(x,y): return any((x+dx,y+dy) in points for dx in range(-4,5) for dy in range(-4,5))
    assert ink(171,129), f'{representation}: missing analytic 45-degree point'
    assert not ink(171,271), f'{representation}: unexpected complementary point below axis'
    print(f'{representation}: ink at analytic 45-degree point and none at reflected point')
