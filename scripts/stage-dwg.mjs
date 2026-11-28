import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const project = fileURLToPath(new URL("../", import.meta.url));
const research = join(project,"verification/research");
const runtime = JSON.parse(readFileSync(join(research,"libredwg-runtime.json"),"utf8"));
const recipe = JSON.parse(readFileSync(join(research,"libredwg-rebuild.json"),"utf8"));
if (process.argv.length !== 4) {
  throw new Error("Use node scripts/stage-dwg.mjs REBUILD_DIRECTORY WRAPPER_NPM_TARBALL.");
}
const [study,npm] = process.argv.slice(2).map(path => resolve(path));
const sourceName = "libredwg-web-" + runtime.sourceCommit;
const source = join(study,sourceName);
const build = join(source,"build-wasm");
const hash = path => createHash("sha256").update(readFileSync(path)).digest("hex");
function checked(path, expected) {
  if (hash(path) !== expected) throw new Error(`DWG staging checksum mismatch for "${path}".`);
  return path;
}
function tar(args) {
  const outcome = spawnSync("tar",args,{stdio:"inherit",env:{...process.env,LC_ALL:"C"}});
  if (outcome.status !== 0) throw outcome.error ?? new Error("Could not prepare the DWG source archive.");
}
const scratch = mkdtempSync(join(project,".dwg-stage-"));
const staged = join(scratch,"dwg-decoder");
const destination = join(project,"public/dwg-decoder");
const previous = join(scratch,"previous");
try {
  mkdirSync(join(staged,"wasm"),{recursive:true});
  tar(["-xf",checked(npm,runtime.wrapperSha256),"-C",scratch,"package/lib"]);
  renameSync(join(scratch,"package/lib"),join(staged,"lib"));
  for (const [name,sha] of Object.entries(runtime.patchedOutputs)) cpSync(checked(join(build,name),sha),join(staged,"wasm",name));
  const archive = join(staged,"source");
  const licenses = join(staged,"licenses");
  mkdirSync(archive);
  mkdirSync(licenses);
  tar(["-xf",checked(join(study,recipe.downloads[0][0]),recipe.downloads[0][2]),"-C",scratch]);
  const pristine = join(scratch,sourceName);
  tar(["-xf",checked(join(study,recipe.downloads[1][0]),recipe.downloads[1][2]),"-C",join(pristine,"jsmn"),"--strip-components=1"]);
  // Keep LibreDWG/wrapper sources and build files, excluding test/example DWG
  // and DXF payloads pending per-fixture redistribution review.
  tar(["-czf",join(archive,"libredwg-web-corresponding-source.tar.gz"),
    "--exclude=*.dwg","--exclude=*.dxf","--exclude=*.wasm","-C",scratch,sourceName]);
  cpSync(join(pristine,"COPYING"),join(licenses,"LIBREDWG-COPYING"));
  cpSync(join(pristine,"jsmn/LICENSE"),join(licenses,"JSMN-LICENSE"));
  for (const [name,sha] of Object.entries(runtime.runtimeLicenses)) {
    cpSync(checked(join(study,"emscripten-linked-licenses",name),sha),join(licenses,name));
  }
  cpSync(checked(join(study,"emscripten-linked-runtime-source.tar.gz"),runtime.runtimeSourceSha256),
    join(archive,"emscripten-linked-runtime-source.tar.gz"));
  for (const name of ["libredwg-rebuild.sh","libredwg-rebuild.json","libredwg-runtime.json",runtime.bindingPatch]) {
    cpSync(join(research,name),join(archive,name));
  }
  writeFileSync(join(staged,"README.txt"), `DWG decoder GPL-3.0-or-later and linked runtime notice texts are in licenses/.
The corresponding source archives, CAD Studio patch and pinned build recipe are in source/.
From this directory, reproduce the shipped patched WASM in a new Docker-accessible host directory:

  DWG_BINDING_PATCH=1 sh source/libredwg-rebuild.sh /absolute/new/scratch
  curl -fSL "${runtime.wrapperTarball}" -o /absolute/pinned-wrapper.tgz

In a CAD Studio source checkout, stage that result before building:

  node scripts/stage-dwg.mjs /absolute/new/scratch /absolute/pinned-wrapper.tgz

Check libredwg-runtime.json for the expected digests. The reassembly recipe fetches hash-pinned upstream archives. The corresponding source archives in this bundle supply the actual decoder and linked runtime source.
`);
  writeFileSync(join(staged,"distribution.json"),JSON.stringify({ wasm:runtime.patchedOutputs["libredwg-web.wasm"],
    source:hash(join(archive,"libredwg-web-corresponding-source.tar.gz")), runtimeSource:runtime.runtimeSourceSha256 },null,2)+"\n");
  mkdirSync(join(project,"public"),{recursive:true});
  if (existsSync(destination)) renameSync(destination,previous);
  try { renameSync(staged,destination); }
  catch (error) { if (existsSync(previous)) renameSync(previous,destination); throw error; }
  console.log("Staged verified DWG decoder, source archives, build recipe, and licenses.");
} finally {
  rmSync(scratch,{recursive:true, force:true});
}
