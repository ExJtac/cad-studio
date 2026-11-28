import json
from pathlib import Path
for scale in [1,2]:
 data=Path(f'verification/m22-scale-{scale}.pgm').read_bytes();head,raw=data.split(b'\n255\n',1);w,h=map(int,head.split()[-2:]);meta=json.loads(Path(f'verification/m22-scale-{scale}.json').read_text());y=round(meta['row']);xs=[x for x in range(w) if raw[y*w+x]<128];assert xs;length=max(xs)-min(xs)+1;assert abs(length-meta['expected'])<=5,(scale,length,meta);print(f'PDF 1:{scale} diameter leader {length/10:.1f}mm at 254dpi')
