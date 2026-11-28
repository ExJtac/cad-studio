import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";

export const sha256 = buffer => createHash("sha256").update(buffer).digest("hex");

export async function dwgLibraryDigest(root) {
  const files = [];
  async function visit(directory) {
    for (const entry of await readdir(new URL(directory,root),{withFileTypes:true})) {
      if (entry.isDirectory()) await visit(directory+entry.name+"/");
      else if (entry.isFile()) files.push(directory+entry.name);
      else throw new Error("Unexpected file kind in staged DWG wrapper.");
    }
  }
  await visit("");
  const output = createHash("sha256");
  for (const name of files.sort()) output.update(name+"\0"+sha256(await readFile(new URL(name,root)))+"\n");
  return output.digest("hex");
}
