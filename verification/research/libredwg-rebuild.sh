#!/bin/sh
# Run with sh verification/research/libredwg-rebuild.sh /absolute/new/scratch-dir
# The scratch directory must be in a Docker-accessible host mount.
set -eu
manifest="$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)/libredwg-rebuild.json"
study=${1:?Pass a new absolute scratch directory in a Docker-accessible host mount.}
case "$study" in /*) ;; *) echo 'Use an absolute scratch directory.' >&2; exit 1;; esac
mkdir "$study"
if [ "${DWG_BINDING_PATCH:-0}" = 1 ]; then
  cp "$(dirname "$manifest")/libredwg-bindings-bt.patch" "$study/"
fi
study="$(CDPATH='' cd -- "$study" && pwd)"
node -e 'for (const row of require(process.argv[1]).downloads) console.log(row.join(" "))' "$manifest" > "$study/downloads.txt"
while read -r name url expected; do
  curl -fsSL --retry 2 --max-time 600 "$url" -o "$study/$name"
  actual=$(LC_ALL=C shasum -a 256 "$study/$name" | cut -d ' ' -f 1)
  test "$actual" = "$expected" || { echo "$name SHA-256 mismatch" >&2; exit 1; }
done < "$study/downloads.txt"

image=$(node -e 'console.log(require(process.argv[1]).buildEnvironment.image)' "$manifest")
debian_packages=$(node -e 'console.log(require(process.argv[1]).buildEnvironment.debianPackages.join(" "))' "$manifest")

docker run --rm -i --platform linux/arm64 --cpus=1 --memory=2g --memory-swap=2g \
  --mount "type=bind,src=$study,dst=/study" --env "DEBIAN_PACKAGES=$debian_packages" \
  "$image" sh -s <<'LINUX'
set -eu
apt-get update
# Manifest entries are version-pinned package names without embedded spaces.
apt-get install -y --no-install-recommends $DEBIAN_PACKAGES
cd /study
tar -xf libredwg-source.tar.gz
source_root=/study/libredwg-web-43488eeb89d1d367d7e89a8e81aeb0a898aa7c2c
tar -xf jsmn.tar.gz -C "$source_root/jsmn" --strip-components=1
mkdir /opt/cad-emsdk
tar -xf sdk.tar.xz -C /opt/cad-emsdk --strip-components=1 \
  --exclude=install/bin/wasm-shell --exclude=install/bin/wasm-fuzz-lattices \
  --exclude=install/bin/wasm-fuzz-types --exclude=install/bin/wasm-reduce \
  --exclude=install/bin/llvm-dwp --exclude=install/bin/clang-scan-deps
export PATH=/opt/cad-emsdk/emscripten:/opt/cad-emsdk/bin:$PATH
export EM_CONFIG=/study/emscripten-config
cat > "$EM_CONFIG" <<'CFG'
LLVM_ROOT = '/opt/cad-emsdk/bin'
BINARYEN_ROOT = '/opt/cad-emsdk'
NODE_JS = '/usr/local/bin/node'
CFG
cd "$source_root"
if [ -f /study/libredwg-bindings-bt.patch ]; then git apply /study/libredwg-bindings-bt.patch; fi
# Git archive lacks repository metadata. Supply the numerical checked tag to configure.
printf '%s\n' 0.9.5 > .tarball-version
autoreconf -f --install --symlink -I m4
mkdir -p build-wasm bindings/javascript/node_modules/typescript bindings/javascript/node_modules/.bin
tar -xf /study/typescript-5.8.2.tgz -C bindings/javascript/node_modules/typescript --strip-components=1
ln -s ../typescript/bin/tsc bindings/javascript/node_modules/.bin/tsc
emcc --version
cd build-wasm
emconfigure ../configure CFLAGS="-O2 -sUSE_ZLIB=1 -DNDEBUG" CC=emcc --enable-release --disable-docs --disable-python --disable-bindings --disable-shared --disable-json
emmake make -j1 -C src
cd ../bindings/javascript
sed -i -e 's/INITIAL_MEMORY=1GB/INITIAL_MEMORY=128MB/' -e 's/MAXIMUM_MEMORY=4GB/MAXIMUM_MEMORY=256MB/' script/build-wasm.mjs
node script/build-wasm.mjs
sha256sum ../../build-wasm/libredwg-web.js ../../build-wasm/libredwg-web.wasm ../../build-wasm/libredwg-web.d.ts
if [ -f /study/libredwg-bindings-bt.patch ]; then
  cd /opt/cad-emsdk/emscripten
  tar -czf /study/emscripten-linked-runtime-source.tar.gz LICENSE src system/lib system/include
  mkdir -p /study/emscripten-linked-licenses
  cp LICENSE /study/emscripten-linked-licenses/EMSCRIPTEN-LICENSE
  cp system/lib/libc/musl/COPYRIGHT /study/emscripten-linked-licenses/MUSL-COPYRIGHT
  cp system/lib/llvm-libc/LICENSE.TXT /study/emscripten-linked-licenses/LLVM-LIBC-LICENSE
  cp system/lib/libunwind/LICENSE.TXT /study/emscripten-linked-licenses/LLVM-LIBUNWIND-LICENSE
  cp system/lib/compiler-rt/LICENSE.TXT /study/emscripten-linked-licenses/COMPILER-RT-LICENSE
  cp system/lib/libcxx/LICENSE.TXT /study/emscripten-linked-licenses/LIBCXX-LICENSE
  cp system/lib/libcxxabi/LICENSE.TXT /study/emscripten-linked-licenses/LIBCXXABI-LICENSE
  cp system/lib/mimalloc/LICENSE /study/emscripten-linked-licenses/MIMALLOC-LICENSE
fi
LINUX
