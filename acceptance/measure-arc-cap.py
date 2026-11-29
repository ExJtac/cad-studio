import json
from pathlib import Path

for name in ['before', 'above', 'none']:
    data = Path(f'verification/m27-cap-{name}.pgm').read_bytes()
    header, pixels = data.split(b'\n255\n', 1)
    width, height = map(int, header.split()[-2:])
    points = json.loads(Path(f'verification/m27-cap-{name}.json').read_text())
    def sample(point):
        x, y = round(point['x']), round(point['y'])
        return min(pixels[(y + dy) * width + x + dx] for dx in range(-1, 2) for dy in range(-1, 2))
    values = {key: sample(point) for key, point in points.items()}
    if name != 'none':
        assert values[name] < 128, (name, values)
    else:
        assert all(value > 230 for value in values.values()), values
    print(name, values)
