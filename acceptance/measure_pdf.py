from pathlib import Path
for scale, expected in [(1,1000),(2,500)]:
    data=Path(f'verification/scale-{scale}.pgm').read_bytes()
    head, pixels = data.split(b'\n255\n',1)
    width,height=map(int,head.split()[-2:])
    xs=[i%width for i,v in enumerate(pixels) if v<128]
    length=max(xs)-min(xs)+1
    assert abs(length-expected)<=4,(scale,length)
    print(f'1:{scale} rendered line = {length} pixels at 254 dpi ({length/10:.1f} mm); page {width} x {height} pixels')
