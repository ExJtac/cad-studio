import json
import sys
name = sys.argv[1]
assert name in ("circle", "lines")
from pathlib import Path

data = Path(f'verification/m25-{name}.pgm').read_bytes()
head, pixels = data.split(b'\n255\n', 1)
width, height = map(int, head.split()[-2:])
samples = json.loads(Path(f'verification/m25-{name}-samples.json').read_text())

def sample(point):
    x, y = round(point['x']), round(point['y'])
    return min(pixels[(y + dy) * width + x + dx] for dx in range(-2, 3) for dy in range(-2, 3))

result = {key: sample(point) for key, point in samples.items()}
assert result['arc'] < 128, result
assert result['chordOnly'] > 230, result
print('PDF 254dpi expected analytic arc present and chord-only point empty', result)
