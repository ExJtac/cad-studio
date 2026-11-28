"""Compare candidate output against paired upstream DXFs via independent ezdxf.

This verifies selected model-space geometry, not whole-file roundtrip fidelity.
Use acceptance/.venv/bin/python and the pinned fixture directory as the argument.
"""
import json
import hashlib
import math
import sys
from pathlib import Path

import ezdxf

root = Path(sys.argv[1])
manifest = json.loads(Path(__file__).with_name('libredwg-fixtures.json').read_text())
for fixture in manifest['fixtures']:
    assert hashlib.sha256((root / fixture['filename']).read_bytes()).hexdigest() == fixture['sha256']
facts = json.loads((root / 'wrapper-facts.json').read_text())


def near(a, b):
    # Paired ASCII DXFs round to decimal text; this is a local fixture comparison.
    assert math.isclose(a, b, rel_tol=1e-12, abs_tol=1e-12), (a, b)


def vector(a, b):
    for x, y in zip(a, b, strict=True):
        near(x, y)


def xyz(point):
    return [point[k] for k in ('x', 'y', 'z')]


for row in facts:
    paired = list(ezdxf.readfile(root / (row['name'] + '.dxf')).modelspace())
    converted = list(ezdxf.readfile(root / (row['name'] + '-converted.dxf')).modelspace())
    assert len(paired) == len(converted) == len(row['entities']) == 1
    source, exported = paired[0], converted[0]
    entity = row['entities'][0]
    assert source.dxftype() == exported.dxftype() == entity['type']
    assert source.dxf.layer == exported.dxf.layer == entity['layer']
    kind = entity['type']
    if kind == 'LINE':
        for field, key in [('start', 'startPoint'), ('end', 'endPoint')]:
            vector(source.dxf.get(field), xyz(entity[key]))
            vector(source.dxf.get(field), exported.dxf.get(field))
    if kind in ('ARC', 'CIRCLE'):
        vector(source.dxf.center, xyz(entity['center']))
        vector(source.dxf.center, exported.dxf.center)
        near(source.dxf.radius, entity['radius'])
        near(source.dxf.radius, exported.dxf.radius)
    if kind == 'ARC':
        for field, key in [('start_angle', 'startAngle'), ('end_angle', 'endAngle')]:
            near(source.dxf.get(field), math.degrees(entity[key]))
            near(source.dxf.get(field), exported.dxf.get(field))
    if kind == 'LWPOLYLINE':
        a, b, c = list(source.get_points('xyb')), list(exported.get_points('xyb')), entity['vertices']
        assert len(a) == len(b) == len(c)
        for original, output, wrapper in zip(a, b, c, strict=True):
            vector(original, output)
            vector(original, [wrapper[k] for k in ('x', 'y', 'bulge')])
        assert not source.closed and not exported.closed and entity['flag'] == 0
    expected_normal = list(source.dxf.get('extrusion', (0, 0, 1)))
    exported_normal = list(exported.dxf.get('extrusion', (0, 0, 1)))
    vector(expected_normal, exported_normal)
    wrapper_normal = xyz(entity['extrusionDirection'])
    if wrapper_normal != expected_normal:
        print(json.dumps({'finding': 'wrapper_extrusion_differs', 'fixture': row['name'],
                          'pairedDxf': expected_normal, 'convertedDxf': exported_normal,
                          'wrapper': wrapper_normal, 'normalized': False}))
    print('PASS', row['name'], 'bounded coordinates/angles/bulges/layer; selected geometry only')
print('LIMIT paired fixture producer provenance beyond upstream association unverified; zero unknown count does not prove completeness.')
