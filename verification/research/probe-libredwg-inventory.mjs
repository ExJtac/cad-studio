// Isolated candidate research. No application import or completeness claim.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';

const packageDir = resolve(process.argv[2]);
const fixtureDir = resolve(process.argv[3]);
const { LibreDwg, Dwg_Object_Supertype } = await import(pathToFileURL(join(packageDir, 'lib/index.js')).href);
const lib = await LibreDwg.create(join(packageDir, 'wasm'));
const manifest = JSON.parse(readFileSync(new URL('./libredwg-extended-fixtures.json', import.meta.url), 'utf8'));
const outputs = [];
for (const fixture of manifest.fixtures.filter(item => item.filename.endsWith('.dwg'))) {
  const bytes = readFileSync(join(fixtureDir, fixture.filename));
  assert.equal(createHash('sha256').update(bytes).digest('hex'), fixture.sha256);
  const filename = 'cad-studio-inventory-' + fixture.filename;
  let pointer;
  try {
    lib.FS.writeFile(filename, bytes);
    const read = lib.dwg_read_file(filename);
    pointer = read.data;
    assert.ok(pointer);
    assert.equal(read.error, 0, 'This fixture probe requires a clean raw read');
    const count = lib.dwg_get_num_objects(pointer);
    const objects = [];
    for (let i = 0; i < count; i++) {
      const object = lib.dwg_get_object(pointer, i);
      assert.ok(object, `Object index ${i} must resolve`);
      const entity = lib.dwg_object_get_supertype(object) === Dwg_Object_Supertype.DWG_SUPERTYPE_ENTITY;
      const handle = lib.dwg_obj_get_handle_value(object);
      const owner = entity ? lib.dwg_object_entity_get_ownerhandle(lib.dwg_object_to_entity(object)) : 0;
      const ownerTio = entity ? lib.dwg_entity_owner(lib.dwg_object_to_entity_tio(object)) : 0;
      const ownerObject = ownerTio ? lib.dwg_obj_generic_to_object(ownerTio) : 0;
      objects.push({ index: i, handle: handle?.toString(16).toUpperCase(), entity,
        type: lib.dwg_object_get_dxfname(object), fixedType: lib.dwg_object_get_fixedtype(object),
        explicitOwnerHandle: owner ? lib.dwg_ref_get_handle_absolute_ref(owner)?.toString(16).toUpperCase() : undefined,
        ownerHandle: ownerObject ? lib.dwg_obj_get_handle_value(ownerObject)?.toString(16).toUpperCase() : undefined });
    }
    const { database, stats } = lib.convertEx(pointer);
    const blocks = database.tables.BLOCK_RECORD.entries.map(block => ({
      handle: block.handle, name: block.name, entities: block.entities,
    }));
    const row = { filename: fixture.filename, rawReadError: read.error,
      version: lib.dwg_get_version_type(pointer), objectCount: count,
      rawEntityCount: objects.filter(object => object.entity).length,
      rawReportedEntityCount: lib.dwg_get_num_entities(pointer), objects, stats,
      entities: database.entities, blocks };
    outputs.push(row);
    console.log(JSON.stringify({ filename: fixture.filename, rawReadError: read.error,
      objectCount: count, rawEntityCount: row.rawEntityCount,
      convertedTopLevelEntities: row.entities.map(item => ({ type: item.type, handle: item.handle })),
      blocks: blocks.map(block => ({ name: block.name, handle: block.handle, entities: block.entities.map(item => ({ type: item.type, handle: item.handle })) })), stats }));
  } finally {
    if (pointer) lib.dwg_free(pointer);
    if (lib.FS.analyzePath(filename, false).exists) lib.FS.unlink(filename);
  }
}
writeFileSync(join(fixtureDir, 'inventory-facts.json'), JSON.stringify(outputs, null, 2) + '\n');
console.log('PASS raw index inventory and converted identity inventory captured; pointers freed. Counts include structural entities and are not an omission metric by themselves.');
