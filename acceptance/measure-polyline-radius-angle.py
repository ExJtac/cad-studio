import json
import os
from pathlib import Path

output = Path(os.environ['CAD_OUTPUT_DIR']).resolve()
if output == Path.cwd() or Path.cwd() in output.parents:
    raise ValueError('CAD_OUTPUT_DIR must be outside the checkout')
data = (output / 'm40-radius-angle.pgm').read_bytes()
head, pixels = data.split(b'\n255\n', 1)
width, height = map(int, head.split()[-2:])
samples = json.loads((output / 'm40-radius-angle-samples.json').read_text())

def sample(point):
    x, y = round(point['x']), round(point['y'])
    return min(pixels[(y + dy) * width + x + dx] for dx in range(-2, 3) for dy in range(-2, 3))

result = {key: sample(point) for key, point in samples.items()}
for key in ['first', 'middle', 'last']:
    assert result[key] < 128, result
assert result['fakeChord'] > 230, result
print('PDF 254dpi all centered arc points present, fake chord empty', result)
