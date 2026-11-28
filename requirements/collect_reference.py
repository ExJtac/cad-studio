#!/usr/bin/env python3
"""Collect public reference metadata, never implementation or article bodies.

This is a discovery inventory, not a claim that every reference topic is a distinct
feature, that the publisher index is exhaustive, or that any behavior is verified.
"""
import concurrent.futures
import argparse
import datetime
import hashlib
import json
import pathlib
import time
import urllib.parse
import urllib.request

ROOT = pathlib.Path(__file__).resolve().parent
PRODUCTS = ['ACD', 'ACDMAC', 'ARCHDESK', 'BLDSYS', 'AMECH_PP', 'ACAD_E', 'PLNT3D', 'MAP', 'RSTR', 'OARX', 'ACADWEB']
SEARCH = 'https://beehive.autodesk.com/community/service/rest/cloudhelp/resource/cloudhelpchannel/search/'
RELEASE = '2027'


def fetch(url):
    for attempt in range(3):
        try:
            request = urllib.request.Request(url, headers={'User-Agent': 'CAD-Studio-reference-inventory/0.1'})
            with urllib.request.urlopen(request, timeout=40) as response:
                raw = response.read()
            return json.loads(raw), hashlib.sha256(raw).hexdigest()
        except Exception:
            if attempt == 2:
                raise
            time.sleep(attempt + 1)


def topics(tree):
    found = {}

    def walk(node, ancestry):
        if isinstance(node, list):
            for child in node:
                walk(child, ancestry)
        elif isinstance(node, dict):
            title = ' '.join(node.get('ttl', '').split())
            path = ancestry + ([title] if title else [])
            link = node.get('ln')
            if link:
                url = urllib.parse.urljoin('https://help.autodesk.com', link)
                entry = found.setdefault(url, {'title': title, 'url': url, 'sourceTopicId': node.get('id'), 'paths': []})
                if path not in entry['paths']:
                    entry['paths'].append(path)
            for key in ('books', 'children'):
                walk(node.get(key, []), path)
    walk(tree, [])
    return sorted(found.values(), key=lambda entry: entry['url'])


def reference_index(product, kind):
    seen = {}
    evidence = []
    start = 0
    reported = None
    observed = 0
    while True:
        params = {'origin': 'upi', 'source': 'all', 'p': product, 'v': RELEASE,
                  'l': 'ENU', 'q': 'title_sort:*', 'subType': kind, 'maxresults': 150,
                  'start': start, 'sort': 'PublishDate desc,title_sort asc'}
        url = SEARCH + '?' + urllib.parse.urlencode(params)
        data, digest = fetch(url)
        total = int(data['totalResult'])
        if reported is None:
            reported = total
        elif reported != total:
            raise RuntimeError(f'{product}/{kind}: publisher total changed during collection')
        entries = data.get('entries', {}).get('item', [])
        if isinstance(entries, dict):
            entries = [entries]
        evidence.append({'url': url, 'sha256': digest, 'returned': len(entries), 'reportedTotal': total})
        previous = len(seen)
        for entry in entries:
            key = entry['url']
            seen[key] = {'title': entry['title'], 'url': key, 'sourceTopicId': entry.get('topicId'),
                         'published': entry.get('publishDate')}
        observed += len(entries)
        start += len(entries)
        if start >= total:
            break
        if not entries or previous == len(seen):
            raise RuntimeError(f'{product}/{kind}: pagination stopped making progress at {start}/{total}')
    return {'reportedTotal': reported, 'observedEntries': observed, 'uniqueTopics': len(seen),
            'indexTraversalComplete': observed == reported and len(seen) == reported,
            'sources': evidence, 'items': sorted(seen.values(), key=lambda entry: (entry['title'], entry['url']))}


def collect(product):
    browser = product == 'ACADWEB'
    base = f'https://help.autodesk.com/view/{product}/' + ('ENU/' if browser else f'{RELEASE}/ENU/')
    config, config_hash = fetch(base + 'config/config.json')
    expected_release = 'NA' if browser else RELEASE
    if config.get('meta', {}).get('product') != product or config['meta'].get('release') != expected_release:
        raise RuntimeError(f'Unexpected publisher configuration for {product}')
    tree, tree_hash = fetch(base + 'data/toctree.json')
    result = {
        'schemaVersion': 1, 'productCode': product, 'productName': config.get('productName'),
        'release': 'unversioned' if browser else RELEASE, 'locale': 'ENU', 'retrievedAt': datetime.datetime.now(datetime.timezone.utc).isoformat(),
        'discoveryStatus': 'indexed_unreviewed', 'implementationStatus': 'unassessed',
        'limitations': ['Reference metadata only; article behavior and command options require individual review.',
                       'Publisher documentation may omit features; API pagination coverage is not product completeness.',
                       'Topics overlap across products; topic counts must not be called distinct feature counts.',
                       'Edition, update, host, and deprecated behavior applicability require individual verification.'],
        'configurationSource': {'url': base + 'config/config.json', 'sha256': config_hash},
        'topicSource': {'url': base + 'data/toctree.json', 'sha256': tree_hash},
        'topics': topics(tree),
    }
    if product not in ('OARX', 'ACADWEB'):
        result['commands'] = reference_index(product, 'command')
        result['systemVariables'] = reference_index(product, 'sysvar')
    suffix = 'current' if browser else RELEASE
    output = ROOT / 'reference' / f'{product.lower()}-{suffix}.json'
    output.parent.mkdir(parents=True, exist_ok=True)
    temporary = output.with_suffix('.json.tmp')
    temporary.write_text(json.dumps(result, ensure_ascii=False, indent=2) + '\n')
    temporary.replace(output)
    summary = {'product': product, 'topics': len(result['topics']),
               'commands': result.get('commands', {}).get('uniqueTopics', 0),
               'systemVariables': result.get('systemVariables', {}).get('uniqueTopics', 0)}
    print(json.dumps(summary), flush=True)
    return summary


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--product', choices=PRODUCTS, action='append', help='Refresh only named products; default refreshes all.')
    selected = parser.parse_args().product or PRODUCTS
    results = []
    errors = []
    with concurrent.futures.ThreadPoolExecutor(max_workers=3) as executor:
        tasks = {executor.submit(collect, product): product for product in selected}
        for future in concurrent.futures.as_completed(tasks):
            try:
                results.append(future.result())
            except Exception as error:
                errors.append({'product': tasks[future], 'error': str(error)})
    if len(selected) < len(PRODUCTS):
        # Keep the source timestamp for untouched snapshots; do not relabel stale
        # snapshots as newly retrieved just because another product was refreshed.
        for product in PRODUCTS:
            if product in selected:
                continue
            suffix = 'current' if product == 'ACADWEB' else RELEASE
            path = ROOT / 'reference' / f'{product.lower()}-{suffix}.json'
            if not path.exists():
                errors.append({'product': product, 'error': 'Not collected'})
                continue
            saved = json.loads(path.read_text())
            results.append({'product': product, 'topics': len(saved['topics']),
                            'commands': saved.get('commands', {}).get('uniqueTopics', 0),
                            'systemVariables': saved.get('systemVariables', {}).get('uniqueTopics', 0),
                            'snapshotRetrievedAt': saved['retrievedAt']})
    summary = {'schemaVersion': 1, 'release': RELEASE, 'browserRelease': 'unversioned',
               'retrievedAt': datetime.datetime.now(datetime.timezone.utc).isoformat(),
               'status': 'partial' if errors else 'configured_indexes_collected',
               'allFeaturesDiscovered': False, 'results': sorted(results, key=lambda row: row['product']), 'errors': errors,
               'remainingDiscovery': ['Command option and system variable semantics',
                                      'Specialized toolset references not tagged by publisher command index',
                                      'Developer API member-level compatibility', 'UI-only workflows and undocumented behaviors']}
    (ROOT / 'reference-summary.json').write_text(json.dumps(summary, indent=2) + '\n')
    if errors:
        raise SystemExit(json.dumps(errors))
