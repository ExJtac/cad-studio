from pathlib import Path
d=Path('verification/block-plot.pgm').read_bytes();head,raw=d.split(b'\n255\n',1);w,h=map(int,head.split()[-2:]);assert abs(w-230)<=1 and abs(h-250)<=1,(w,h)
ys=[y for y in range(90,151) if any(raw[y*w+x]<128 for x in range(129,132))]
assert ys and abs(min(ys)-100)<=2 and abs(max(ys)-140)<=2,(min(ys),max(ys))
assert not any(raw[y*w+x]<128 for x in range(129,132) for y in [90,150])
print(f'Poppler 254 dpi: rotated 4 mm block line spans y={min(ys)}..{max(ys)} px; page {w}x{h} px')
