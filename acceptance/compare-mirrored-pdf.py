from pathlib import Path

def image(name):
 data=Path('verification/m20-text-'+name+'.pgm').read_bytes();head,raw=data.split(b'\n255\n',1);w,h=map(int,head.split()[-2:]);assert len(raw)==w*h;return w,h,raw
w,h,a=image('normal');x,y,b=image('reflected');assert (w,h)==(x,y)
mae=sum(abs(a[row*w+col]-b[(h-1-row)*w+col]) for row in range(h) for col in range(w))/(w*h)
assert mae<4, f'PDF reflected ink does not match independent vertical pixel reflection: MAE {mae}'
print(f'Poppler PDF vertical reflected ink MAE {mae:.3f} (254 dpi)')
