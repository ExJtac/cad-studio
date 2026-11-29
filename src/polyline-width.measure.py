import json, os
from pathlib import Path
out=Path(os.environ['CAD_OUTPUT_DIR']).resolve()
fixture=os.environ.get('CAD_FIXTURE','m41-width')
if out==Path.cwd() or Path.cwd() in out.parents: raise ValueError('External output directory required')
head,pixels=(out/os.environ.get('CAD_RASTER',fixture+'.pgm')).read_bytes().split(b'\n255\n',1)
width,height=map(int,head.split()[-2:]);samples=json.loads((out/(fixture.replace('-seam','')+'-samples.json')).read_text())
values={} if fixture.endswith('-seam') else {k:pixels[round(p['y'])*width+round(p['x'])] for k,p in samples.items()}
if fixture=='m42-mixed-seam':
    assert (width,height)==(1200,867),(width,height)
    sampled=[pixels[y*width+x] for y in range(490,506) for x in (685,686,687)]
    assert max(sampled)<16,max(sampled)
    print('PASS mixed line/arc seam',len(sampled),'pixels; max gray',max(sampled))
elif fixture in ('m41-square','m41-square-cw'):
    assert values['strip']<128 and values['joinInside']<128,values
    assert values['bevelVoid']>230 and values['interior']>230,values
elif fixture not in ('m41-square-seam','m41-square-cw-seam'):
    assert values['inside']<128 and values['endInside']<128,values
    assert values['outside']>230 and values['endOutside']>230,values
if fixture in ('m41-square-seam','m41-square-cw-seam'):
    assert (width,height)==(1200,1200), (width,height)
    sampled=[]
    for coordinate in range(390,406):
        for delta in (-1,0,1):
            for x,y in [(412+delta,coordinate),(coordinate,412+delta),(coordinate+410,412+delta),(412+delta,coordinate+410)]:
                sampled.append(pixels[y*width+x]); assert sampled[-1] < 16, (x,y,sampled[-1])
    print('PASS PDF compound seam',len(sampled),'pixels; max gray',max(sampled))
elif fixture!='m42-mixed-seam':
    if fixture=='m42-taper':
        import math
        area=sum(255-value for value in pixels)/255/100
        assert abs(area-7.5*math.pi)<.25,(area,7.5*math.pi)
        print('PASS PDF taper area mm²',area,'expected',7.5*math.pi)
    print('PASS PDF width physical ink',values)
