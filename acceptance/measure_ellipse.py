from pathlib import Path
for form in ['svg','pdf']:
 d=Path(f'verification/ellipse-plot-{form}.pgm').read_bytes();head,raw=d.split(b'\n255\n',1);w,h=map(int,head.split()[-2:]);coords=[(i%w,i//w) for i,v in enumerate(raw) if v<128];assert coords
 xs,ys=zip(*coords);width=max(xs)-min(xs)+1;height=max(ys)-min(ys)+1
 assert abs(width-200)<=4 and abs(height-100)<=4,(form,width,height)
 assert raw[150*w+200]>240
 print(f'{form}: ellipse ink bounds {width/10:.1f}×{height/10:.1f} mm, center unfilled at 254 dpi')
