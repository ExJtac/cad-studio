"""Selected fixture checks via ezdxf and raw/converted identity reconciliation.

This is not a generic DWG completeness evaluator. Structural exclusions below
are explicit for these two fixtures; other object families need their own rules.
"""
import hashlib
import json
import math
import sys
from pathlib import Path

import ezdxf

root = Path(sys.argv[1])
manifest = json.loads(Path(__file__).with_name('libredwg-extended-fixtures.json').read_text())
for item in manifest['fixtures']:
    assert hashlib.sha256((root / item['filename']).read_bytes()).hexdigest() == item['sha256']
facts = json.loads((root / 'inventory-facts.json').read_text())
for row in facts:
    raw = {obj['handle']: obj for obj in row['objects'] if obj['entity'] and obj['type'] not in ('BLOCK', 'ENDBLK')}
    converted = {entity['handle']: (block, entity) for block in row['blocks'] for entity in block['entities']}
    assert raw.keys() == converted.keys(), (raw.keys(), converted.keys())
    for handle, obj in raw.items():
        block, entity = converted[handle]
        assert obj['type'] == entity['type']
        assert obj['ownerHandle'] == block['handle'] == entity['ownerBlockRecordSoftId']
    print(json.dumps({'fixture': row['filename'], 'rawDrawableHandles': sorted(raw),
                      'blockOwnershipReconciled': True, 'structuralExclusions': ['BLOCK', 'ENDBLK']}))

ellipse_row = next(row for row in facts if row['filename'] == 'Ellipse.dwg')
entities = list(ezdxf.readfile(root / 'Ellipse.dxf').modelspace())
assert len(entities) == len(ellipse_row['entities']) == 1
source, decoded = entities[0], ellipse_row['entities'][0]
assert source.dxftype() == decoded['type'] == 'ELLIPSE'
assert source.dxf.layer == decoded['layer']

def near(a, b):
    assert math.isclose(a, b, rel_tol=1e-12, abs_tol=1e-12), (a, b)

for field, key in [('center', 'center'), ('major_axis', 'majorAxisEndPoint'), ('extrusion', 'extrusionDirection')]:
    for value, axis in zip(source.dxf.get(field), 'xyz', strict=True):
        near(value, decoded[key][axis])
for field, key in [('ratio', 'axisRatio'), ('start_param', 'startAngle'), ('end_param', 'endAngle')]:
    near(source.dxf.get(field), decoded[key])
print('PASS paired ezdxf ELLIPSE center, relative major axis, ratio, radian parameters, extrusion and layer.')
print('LIMIT two selected fixtures only; block file has two unreferenced LINE definitions and no INSERT, not an insertion transform test.')
