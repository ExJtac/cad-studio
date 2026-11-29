import json
from pathlib import Path

data = Path('verification/m37-polyline.pgm').read_bytes()
head, pixels = data.split(b'\n255\n', 1)
width, height = map(int, head.split()[-2:])
samples = json.loads(Path('verification/m37-polyline-samples.json').read_text())

def sample(point):
    x, y = round(point['x']), round(point['y'])
    return min(pixels[(y + dy) * width + x + dx] for dx in range(-2, 3) for dy in range(-2, 3))

result = {key: sample(point) for key, point in samples.items()}
for key in ['first', 'middle', 'last']:
    assert result[key] < 128, result
assert result['fakeChord'] > 230, result
print('PDF 254dpi all source, arc and tangent line present, excluded upper arc empty', result)
