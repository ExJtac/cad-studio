import json
from pathlib import Path
for name in ['horizontal','vertical']:
 data=Path(f'verification/m22-{name}.pgm').read_bytes();head,raw=data.split(b'\n255\n',1);w,h=map(int,head.split()[-2:]);points=json.loads(Path(f'verification/m22-{name}-samples.json').read_text());
 def sample(pt):
  x,y=round(pt['x']),round(pt['y']);return min(raw[(y+dy)*w+x+dx] for dx in [-1,0,1] for dy in [-1,0,1])
 values={k:sample(v) for k,v in points.items()};assert values['hole']>230,values;assert values['ring']<120,values;assert values['slash']<120,values;print(name,values)
