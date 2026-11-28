from pathlib import Path

def ink_bounds(path):
 data=Path(path).read_bytes(); header,raw=data.split(b'\n255\n',1);w,h=map(int,header.split()[-2:]); coords=[(i%w,i//w) for i,v in enumerate(raw) if v<128];assert coords
 xs,ys=zip(*coords);return max(xs)-min(xs)+1,max(ys)-min(ys)+1
for representation in ['pdf','svg']:
 a=ink_bounds(f'verification/text-0-{representation}.pgm');b=ink_bounds(f'verification/text-90-{representation}.pgm')
 assert abs(a[1]-100)<=3,(representation,a)
 assert abs(b[0]-100)<=3,(representation,b)
 assert abs(a[0]-b[1])<=3,(representation,a,b)
 print(f'{representation}: 10 mm cap height {a[1]/10:.1f} mm, rotated cap width {b[0]/10:.1f} mm at 254 dpi')
