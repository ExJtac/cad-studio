#!/usr/bin/env python3
"""Index toolset/browser reference tables omitted by the common command index."""
import datetime
import hashlib
import json
import pathlib
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET

ROOT = pathlib.Path(__file__).resolve().parent
SOURCES = {
    'electrical': 'https://help.autodesk.com/cloudhelp/2027/ENU/AutoCAD-Electrical/files/GUID-33E21585-A333-42FF-AC86-9EE541B7FB77.htm',
    'raster': 'https://help.autodesk.com/cloudhelp/2027/ENU/AutoCAD-RasterDesign/files/GUID-6E7045EB-CDF9-4506-B49A-0AB6D23F6D06.htm',
    'map': 'https://help.autodesk.com/cloudhelp/2027/ENU/MAP3D-Use/files/GUID-26FA9995-3648-4713-BF3B-7C7D6A9D69CF.htm',
    'browser': 'https://help.autodesk.com/cloudhelp/ENU/AutoCAD-Web-Help/files/AutoCAD_Web_Help_List_Commands_html.html',
}


def content(node):
    return ' '.join(''.join(node.itertext()).split())


def collect(kind, url):
    with urllib.request.urlopen(url, timeout=40) as response:
        raw = response.read()
    tree = ET.fromstring(raw)
    entries = []
    if kind == 'electrical':
        for term in tree.findall('.//dt'):
            anchor = term.find('a')
            if anchor is not None:
                entries.append({'label': content(term), 'referenceUrl': urllib.parse.urljoin(url, anchor.attrib['href']), 'commandSymbol': None})
    elif kind in ('raster', 'map'):
        for row in tree.findall('.//tbody/tr'):
            cells = row.findall('td')
            if len(cells) != 2:
                continue
            cell = cells[1] if kind == 'raster' else cells[0]
            anchor = cell.find('.//a')
            fragment = next((node.attrib['id'] for node in cell.iter() if 'id' in node.attrib), None)
            reference = urllib.parse.urljoin(url, anchor.attrib['href']) if anchor is not None else url + ('#' + fragment if fragment else '')
            entries.append({'commandExpression': content(cell), 'referenceUrl': reference})
    else:
        for node in tree.findall(".//div[@id='body-content']/ul/li"):
            expression = content(node)
            # The publisher list has one upper-case command expression per item.
            if expression and expression.split()[0].lstrip('-').isalnum() and expression.split()[0].upper() == expression.split()[0]:
                entries.append({'commandExpression': expression, 'referenceUrl': url})
    if not entries:
        raise RuntimeError(f'No entries parsed from {kind}; source layout may have changed')
    release = 'unversioned' if kind == 'browser' else '2027'
    if release == '2027':
        meta = {node.attrib.get('name'): node.attrib.get('content') for node in tree.findall('.//meta')}
        if meta.get('release') != release:
            raise RuntimeError(f'Unexpected release metadata in {kind}')
    result = {'schemaVersion': 1, 'kind': kind, 'release': release,
              'retrievedAt': datetime.datetime.now(datetime.timezone.utc).isoformat(),
              'source': {'url': url, 'sha256': hashlib.sha256(raw).hexdigest()},
              'discoveryStatus': 'indexed_unreviewed', 'implementationStatus': 'unassessed',
              'limitations': ['Reference labels and command expressions only; options and actual behavior not verified.',
                             'Entries can overlap the main inventory; count is not a count of distinct features.'],
              'entries': entries}
    output = ROOT / 'reference' / f'supplemental-{kind}.json'
    output.write_text(json.dumps(result, indent=2) + '\n')
    print(json.dumps({'kind': kind, 'entries': len(entries)}), flush=True)


if __name__ == '__main__':
    for kind, url in SOURCES.items():
        collect(kind, url)
