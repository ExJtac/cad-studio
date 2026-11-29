"""Check physical PDF ink and independent circular SVG chord error."""
import json,math,os,re,sys
from pathlib import Path
p=Path(os.environ['CAD_OUTPUT_DIR']).resolve()
if p==Path.cwd() or Path.cwd() in p.parents: raise ValueError('External output directory required')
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
