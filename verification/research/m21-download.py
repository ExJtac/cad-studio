"""Fetch pinned research pairs into caller-selected directory, verifying sizes and SHA-256."""
import hashlib,json,sys,urllib.request
from pathlib import Path
manifest=json.loads(Path('verification/research/m21-fixtures.json').read_text());root=Path(sys.argv[1]);root.mkdir(parents=True,exist_ok=True)
for item in manifest['fixtures']:
 target=root/item['filename'];data=urllib.request.urlopen(item['source'],timeout=30).read()
 if len(data)!=item['bytes'] or hashlib.sha256(data).hexdigest()!=item['sha256']:raise ValueError('hash/size mismatch: '+item['filename'])
 target.write_bytes(data)
 print(item['filename'],len(data),item['sha256'])
