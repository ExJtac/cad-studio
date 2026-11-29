"""Independent authored-chain oracle for width-preserving Join.

Expected outgoing channels, traversal and dormant losses come from physical
chains constructed in Python, not the implementation's graph. Independent line
and circle witnesses check actual ink after Join. Output is JSON on stdout;
set CAD_NODE to the pinned Node executable.
"""
from pathlib import Path
import hashlib
import itertools
import json
import math
import os
import subprocess

ROOT = Path(__file__).resolve().parents[1]


def point(x, y):
    return {'x': x, 'y': y}


def vertex(p, bulge=0, width=None):
    result = {'point': p, 'bulge': bulge}
    if width is not None and (width['start'] or width['end']):
        result['width'] = width
    return result


def reverse_width(width):
    return None if width is None else {'start': width['end'], 'end': width['start']}


def witness(a, b, bulge, width, factor):
    dx, dy = b['x']-a['x'], b['y']-a['y']
    length = math.hypot(dx, dy)
    half_width = (width['start']+width['end'])/2
    if bulge == 0:
        return point((a['x']+b['x'])/2-dy/length*half_width*factor,
                     (a['y']+b['y'])/2+dx/length*half_width*factor)
    # Center and radius from chord/bulge, independently of production frames.
    cx = (a['x']+b['x'])/2-dy*(1/bulge-bulge)/4
    cy = (a['y']+b['y'])/2+dx*(1/bulge-bulge)/4
    radius = length*(abs(bulge)+1/abs(bulge))/4
    angle = math.atan2(a['y']-cy, a['x']-cx)+2*math.atan(bulge)
    return point(cx+(radius+half_width*factor)*math.cos(angle),
                 cy+(radius+half_width*factor)*math.sin(angle))


samples, targets = [], []
for closed, scale, mask, anchor, mode in itertools.product(
        [False, True], [2.**-20, 1., 2.**20], range(8), range(3), ['anchored', 'multiple']):
    coordinates = ([(0, 0), (10, 0), (15, 10), (10, 20), (0, 20), (-5, 10)] if closed
                   else [(0, 0), (10, 0), (20, 8), (30, 8), (40, -2), (50, -2), (60, 4)])
    points = [point(x*scale, y*scale) for x, y in coordinates]
    bulges = [0., .5, -2., 0., 1., -.25]
    widths = [{'start': a*scale, 'end': b*scale} for a, b in [(2, 6), (6, 0), (12, 16), (0, 3), (2, 2), (4, 1)]]
    ends = [points[(i+1) % len(points)] for i in range(6)]
    entities = []
    for component in range(3):
        reverse = bool(mask & (1 << component))
        edge_indices = [2*component+1, 2*component] if reverse else [2*component, 2*component+1]
        vertices = [vertex(ends[i] if reverse else points[i], -bulges[i] if reverse else bulges[i],
                           reverse_width(widths[i]) if reverse else widths[i]) for i in edge_indices]
        last = points[2*component] if reverse else ends[2*component+1]
        # One component has no dormant width: loss reporting must preserve omission.
        dormant = None if component == 1 else {'start': (component+7)*scale, 'end': (component+11)*scale}
        vertices.append(vertex(last, component+1, dormant))
        entities.append({'kind': 'polyline', 'id': f'part{component}', 'layerId': '0', 'closed': False, 'vertices': vertices})
    forward = not bool(mask & (1 << anchor))
    if closed:
        first = 2*anchor if forward else (2*anchor+1) % 6
        order = [(first+(i if forward else -i)) % 6 for i in range(6)]
    else:
        order = list(range(6)) if forward else list(reversed(range(6)))
    expected_vertices = [vertex(points[i] if forward else ends[i], bulges[i] if forward else -bulges[i],
                                widths[i] if forward else reverse_width(widths[i])) for i in order]
    survivor = None
    if not closed:
        final_component = 2 if forward else 0
        survivor = final_component if bool(mask & (1 << final_component)) != forward else None
        expected_vertices.append(entities[survivor]['vertices'][-1] if survivor is not None else
                                 vertex(ends[-1] if forward else points[0]))
    losses = sorted([{'id': e['id'], 'width': e['vertices'][-1]['width']} for i, e in enumerate(entities)
                     if i != survivor and 'width' in e['vertices'][-1]], key=lambda x: x['id'])
    lost_bulges = sorted([{'id': e['id'], 'bulge': e['vertices'][-1]['bulge']} for i, e in enumerate(entities)
                         if i != survivor], key=lambda x: x['id'])
    queries = []
    for i in order:
        queries.append({'inside': witness(points[i], ends[i], bulges[i], widths[i], .25),
                        'outside': witness(points[i], ends[i], bulges[i], widths[i], .75), 'epsilon': scale*1e-6})
    # Multiple mode chooses first document entity, not caller selection order.
    document_order = entities[anchor:]+entities[:anchor] if mode == 'multiple' else entities
    samples.append({'id': f'{mode}_{closed}_{scale}_{mask}_{anchor}', 'entities': document_order,
                    'anchor': f'part{anchor}', 'mode': mode, 'queries': queries})
    targets.append({'vertices': expected_vertices, 'closed': closed, 'losses': losses, 'bulges': lost_bulges})

paths = ['src/join.ts', 'src/cad.ts', 'src/polyline.ts', 'src/polyline-width.ts',
         'src/polyline-width-curve.ts', 'src/analytic.ts', 'src/geometry.ts', 'src/selection.ts']


def hashes():
    return {p: hashlib.sha256((ROOT/p).read_bytes()).hexdigest() for p in paths}


before = hashes()
js = '''
import {readFileSync} from 'node:fs';
import {History,parseDocument,serializeDocument,bounds,validateDocument} from './src/cad.ts';
import {selectInRegion} from './src/selection.ts';
const samples=JSON.parse(readFileSync(0,'utf8'));
console.log(JSON.stringify(samples.map(s=>{try{
 const h=new History();h.execute({type:'add-many',entities:s.entities});
 const source=serializeDocument(h.document),revision=h.revision;
 const ids=s.entities.map(e=>e.id).reverse();
 const result=s.mode==='multiple'?h.joinMultiple(ids):h.joinEntities(s.anchor,ids);
 const joined=h.document.entities[0],serialized=serializeDocument(h.document);
 const native=JSON.stringify(parseDocument(serialized))===JSON.stringify(h.document);
 const changedOnce=h.revision===revision+1;
 const hits=s.queries.map((q,i)=>{
   const next=joined.vertices[(i+1)%joined.vertices.length];
   const segment={...joined,closed:false,vertices:[joined.vertices[i],{point:next.point,bulge:0}]};
   const doc=validateDocument({...h.document,entities:[segment]});
   const hit=(doc,p)=>selectInRegion(doc,{x:p.x-q.epsilon,y:p.y-q.epsilon},{x:p.x+q.epsilon,y:p.y+q.epsilon},'crossing').includes(joined.id);
   return {inside:hit(doc,q.inside),outside:hit(doc,q.outside),whole:hit(h.document,q.inside),bounds:bounds([segment])};
 });
 h.undo();const undo=serializeDocument(h.document)===source;
 h.redo();const redo=serializeDocument(h.document)===serialized;
 return {id:s.id,result,entities:h.document.entities,native,changedOnce,undo,redo,hits};
}catch(e){return {id:s.id,error:String(e)};}})));
'''
result = subprocess.run([os.environ.get('CAD_NODE', 'node'), '--experimental-strip-types', '--input-type=module', '--eval', js],
                        cwd=ROOT, input=json.dumps(samples), text=True, capture_output=True, check=True)
actuals = json.loads(result.stdout)
counts = {'chains': 0, 'outgoingChannels': 0, 'dormantReports': 0, 'inside': 0, 'outside': 0, 'joinedInk': 0, 'witnessBounds': 0, 'nativeHistory': 0}
failures = []
for sample, target, actual in zip(samples, targets, actuals, strict=True):
    try:
        assert actual['id'] == sample['id']
        assert 'error' not in actual, actual.get('error')
        assert actual['native'] and actual['changedOnce'] and actual['undo'] and actual['redo']
        assert len(actual['entities']) == 1
        joined = actual['entities'][0]
        assert joined['id'] == sample['anchor'] and joined['layerId'] == '0'
        assert joined['closed'] == target['closed']
        assert joined['vertices'] == target['vertices'], (joined['vertices'], target['vertices'])
        assert sorted(actual['result']['lostDormantWidths'], key=lambda x: x['id']) == target['losses']
        assert sorted(actual['result']['lostDormantBulges'], key=lambda x: x['id']) == target['bulges']
        assert actual['result']['changed'] and not actual['result']['skipped']
        counts['outgoingChannels'] += 6
        counts['dormantReports'] += 2
        for hit, query in zip(actual['hits'], sample['queries'], strict=True):
            assert hit['inside'] and not hit['outside'] and hit['whole'], hit
            box, q = hit['bounds'], query['inside']
            assert box['minX'] <= q['x'] <= box['maxX'] and box['minY'] <= q['y'] <= box['maxY'], (box, q)
            counts['witnessBounds'] += 1
            counts['inside'] += 1
            counts['outside'] += 1
            counts['joinedInk'] += 1
        counts['nativeHistory'] += 1
        counts['chains'] += 1
    except Exception as error:
        failures.append({'id': sample['id'], 'error': repr(error)})
after = hashes()
if before != after:
    failures.append({'id': 'source-stability', 'error': 'Source changed during run; repeat after freeze.'})
print(json.dumps({'method': __doc__, 'passed': counts, 'failed': len(failures), 'failures': failures,
                  'sourceStable': before == after, 'sourceFiles': before}, indent=2))
raise SystemExit(bool(failures))
