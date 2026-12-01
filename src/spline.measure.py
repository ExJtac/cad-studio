"""Check physical PDF ink and independent circular SVG chord error."""
import json,math,os,re,sys
from pathlib import Path
p=Path(os.environ['CAD_OUTPUT_DIR']).resolve()
if p==Path.cwd() or Path.cwd() in p.parents: raise ValueError('External output directory required')
if '--m54' in sys.argv or '--m55' in sys.argv or '--m56' in sys.argv or '--m57' in sys.argv or '--m58-trim' in sys.argv or '--m58-extend' in sys.argv or '--m59-trim' in sys.argv or '--m59-extend' in sys.argv:
    name='m59-pair-trim' if '--m59-trim' in sys.argv else 'm59-pair-extend' if '--m59-extend' in sys.argv else 'm58-spline-trim' if '--m58-trim' in sys.argv else 'm58-spline-extend' if '--m58-extend' in sys.argv else 'm57-ellipse-trim' if '--m57' in sys.argv else 'm56-ellipse-break' if '--m56' in sys.argv else 'm55-join' if '--m55' in sys.argv else 'm54-break'
    head,pixels=(p/(name+'.pgm')).read_bytes().split(b'\n255\n',1);width,height=map(int,head.split()[-2:]);samples=json.loads((p/(name+'-samples.json')).read_text())
    def sample(q):
        x,y=round(q['x']),round(q['y']);return min(pixels[(y+j)*width+x+i] for j in range(-2,3) for i in range(-2,3))
    left,right,gap=sample(samples['on']),sample(samples['right']),sample(samples['outside']);assert left<128 and right<128 and gap>230,(left,right,gap)
    print('PASS '+name+' PDF retained ink and void',left,right,gap);sys.exit()
if '--m53' in sys.argv:
    first=(p/'m53-periodic.pgm').read_bytes();second=(p/'m53-clamped.pgm').read_bytes()
    assert first==second
    head,pixels=first.split(b'\n255\n',1);width,height=map(int,head.split()[-2:]);ink=sum(value<128 for value in pixels)
    assert width>0 and height>0 and ink>100
    print('PASS PDF periodic/clamped raster identity',width,height,'ink pixels',ink);sys.exit()
if '--m52' in sys.argv:
    head,pixels=(p/'m52-converted.pgm').read_bytes().split(b'\n255\n',1)
    width,height=map(int,head.split()[-2:]);samples=json.loads((p/'m52-converted-samples.json').read_text())
    def sample(q):
        x,y=round(q['x']),round(q['y']);return min(pixels[(y+j)*width+x+i] for j in range(-2,3) for i in range(-2,3))
    on,outside=sample(samples['on']),sample(samples['outside']);assert on<128 and outside>230,(on,outside)
    print('PASS converted spline PDF ink/void',on,outside);sys.exit()
if '--m51' in sys.argv:
    head,pixels=(p/'m51-kink.pgm').read_bytes().split(b'\n255\n',1)
    width,height=map(int,head.split()[-2:]);samples=json.loads((p/'m51-kink-samples.json').read_text())
    def patch(q):
        x,y=round(q['x']),round(q['y']);return [pixels[(y+j)*width+x+i] for j in range(-2,3) for i in range(-2,3)]
    on=min(patch(samples['on']));left=min(patch(samples['left']));right=min(patch(samples['right']));outside=min(patch(samples['outside']));assert max(on,left,right)<128 and outside>230,(on,left,right,outside)
    import runpy
    from decimal import Decimal, localcontext
    with localcontext() as context:
        context.prec=80
        fit={'points':[{'x':x,'y':y} for x,y in [(0,0),(20,30),(40,-10),(60,0)]], 'parameterization':'uniform','tolerance':0,'kinks':[1]}
        sites,coefficients=runpy.run_path('src/spline-fit.numeric.py')['polynomials'](fit,'open')
        raw=re.search(r'<path d="([^"]+)',(p/'m51-kink.svg').read_text()).group(1)
        nums=[float(x) for x in re.findall(r'[-+]?\d*\.?\d+(?:[eE][-+]?\d+)?',raw)]
        points=[(x-10,40-y) for x,y in zip(nums[::2],nums[1::2])]
        assert math.dist(points[0],(0,0))<1e-9 and math.dist(points[-1],(60,0))<1e-9
        assert any(math.dist(q,(20,30))<1e-9 for q in points)
        assert all(a[0]<b[0] for a,b in zip(points,points[1:]))
        def oracle(x):
            u=Decimal(str(x))/Decimal(60);span=min(2,int(u*3));local=(u-sites[span])/(sites[span+1]-sites[span])
            return float(sum(coefficients[1][4*span+i]*(local**i if i else Decimal(1)) for i in range(4)))
        vertex_error=max(abs(y-oracle(x)) for x,y in points)
        chord_error=0.0
        for a,b in zip(points,points[1:]):
            slope=(b[1]-a[1])/(b[0]-a[0])
            for span in range(3):
                lo=max(a[0],20*span);hi=min(b[0],20*(span+1))
                if hi<lo: continue
                c=[float(coefficients[1][4*span+i]) for i in range(4)]
                roots=[];A=3*c[3];B=2*c[2];C=c[1]-20*slope
                if abs(A)<1e-15:
                    if abs(B)>1e-15: roots=[-C/B]
                else:
                    disc=B*B-4*A*C
                    if disc>=0: roots=[(-B-math.sqrt(disc))/(2*A),(-B+math.sqrt(disc))/(2*A)]
                candidates=[lo,hi]+[20*(span+t) for t in roots if lo<20*(span+t)<hi]
                for x in candidates:
                    residual=abs(oracle(x)-(a[1]+slope*(x-a[0])))/math.sqrt(1+slope*slope)
                    chord_error=max(chord_error,residual)
        assert vertex_error<1e-8 and chord_error<.020001,(vertex_error,chord_error)
    print('PASS edited kink PDF corner/both sides/void',on,left,right,outside,'SVG vertex/chord max',vertex_error,chord_error);sys.exit()
a=(p/'m49-quarter.svg').read_text();b=(p/'m49-quarter-translated.svg').read_text()
pa=re.search(r'<path d="([^"]+)',a).group(1);pb=re.search(r'<path d="([^"]+)',b).group(1);assert pa==pb
numbers=[float(x) for x in re.findall(r'[-+]?\d*\.?\d+(?:[eE][-+]?\d+)?',pa)];points=list(zip(numbers[::2],numbers[1::2]))
assert math.dist(points[0],(60,60))<1e-9 and math.dist(points[-1],(10,10))<1e-9
assert all(abs(math.hypot(x-10,y-60)-50)<1e-9 for x,y in points)
angles=[math.atan2(60-y,x-10) for x,y in points];assert all(a < b for a,b in zip(angles,angles[1:]));assert abs(angles[0])<1e-12 and abs(angles[-1]-math.pi/2)<1e-12
sagitta=max(abs(50-math.hypot((a[0]+b[0])/2-10,(a[1]+b[1])/2-60)) for a,b in zip(points,points[1:]));assert sagitta<=.020001,(sagitta,len(points))
head,pixels=(p/'m49-quarter.pgm').read_bytes().split(b'\n255\n',1);width,height=map(int,head.split()[-2:]);samples=json.loads((p/'m49-quarter-samples.json').read_text())
def patch(q):
 x,y=round(q['x']),round(q['y']);return [pixels[(y+j)*width+x+i] for j in range(-2,3) for i in range(-2,3)]
on=min(patch(samples['on']));outside=min(patch(samples['outside']));assert on<128 and outside>230,(on,outside)
print('PASS PDF ink',on,outside,'SVG translated identical; segments',len(points)-1,'max sagitta mm',sagitta)
edited_path=p/'m50-edited.svg'
if '--m50' in sys.argv:
    path=re.search(r'<path d="([^"]+)',edited_path.read_text()).group(1)
    nums=[float(x) for x in re.findall(r'[-+]?\d*\.?\d+(?:[eE][-+]?\d+)?',path)]
    points=list(zip(nums[::2],nums[1::2]))
    assert math.dist(points[0],(60,60))<1e-9 and math.dist(points[-1],(10,10))<1e-9
    assert all(abs(math.hypot(x-10,y-60)-50)<1e-8 for x,y in points)
    angles=[math.atan2(60-y,x-10) for x,y in points];assert all(a < b for a,b in zip(angles,angles[1:]));assert abs(angles[0])<1e-12 and abs(angles[-1]-math.pi/2)<1e-12
    error=max(abs(50-math.hypot((a[0]+b[0])/2-10,(a[1]+b[1])/2-60)) for a,b in zip(points,points[1:]))
    assert error<=.020001,error
    head,edited_pixels=(p/'m50-edited.pgm').read_bytes().split(b'\n255\n',1)
    ew,eh=map(int,head.split()[-2:]);assert (ew,eh)==(width,height)
    pixels=edited_pixels;assert min(patch(samples['on']))<128 and min(patch(samples['outside']))>230
    print('PASS edited PDF ink and SVG radius/absolute sagitta',error)
