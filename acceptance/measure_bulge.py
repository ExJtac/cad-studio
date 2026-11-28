from pathlib import Path

def ink(path,x,y):
 d=Path(path).read_bytes();head,raw=d.split(b'\n255\n',1);w,h=map(int,head.split()[-2:]);return any(0<=x+dx<w and 0<=y+dy<h and raw[(y+dy)*w+x+dx]<128 for dx in range(-4,5) for dy in range(-4,5))
for form in ['svg','pdf']:
 assert ink(f'verification/bulge-positive-{form}.pgm',150,150)
 assert not ink(f'verification/bulge-positive-{form}.pgm',150,100)
 assert ink(f'verification/bulge-negative-{form}.pgm',150,100)
 assert not ink(f'verification/bulge-negative-{form}.pgm',150,150)
 print(f'{form}: 10 mm chord semicircles have correct signed 5 mm sagitta and no chord ink at 254 dpi')
