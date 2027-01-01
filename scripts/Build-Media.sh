#!/usr/bin/env bash
# Run in Ubuntu 22.04 x86_64 / WSL with bash, curl, dpkg-deb, make, tar, xz, python3, pkg-config.
# No system package installation. Output is for Windows 10+ x64.
set -euo pipefail
cd "$(dirname "$0")/.."
repo=$PWD
stage=$repo
if [[ -n "${1:-}" ]]; then stage=$(wslpath -u "$1")
elif [[ -f "$repo/.pagepilot-build-root" ]]; then stage=$(wslpath -u "$(tr -d '\r\n' < "$repo/.pagepilot-build-root")")
fi
cache=$stage/.temp/media
dest=$stage/dist/Media
mkdir -p "$cache" "$dest"
scratch=/tmp
if [[ "$stage" != "$repo" ]]; then scratch="$cache"; fi
build=$(mktemp -d "$scratch/pagepilot-media-XXXXXXXX")
echo "Isolated build: $build"
fetch(){
  local hash=$1 url=$2 file="$cache/$3"
  if [[ ! -f "$file" ]]; then
    curl -fsSL --retry 3 --max-time 300 "$url" -o "$file.part"
    echo "$hash  $file.part" | sha256sum -c -
    mv "$file.part" "$file"
  fi
  echo "$hash  $file" | sha256sum -c -
}
source_tar=ffmpeg-8.1.4.tar.xz
if [[ -f "$repo/upstream-source/$source_tar" ]]; then cp "$repo/upstream-source/$source_tar" "$cache/"; fi
fetch 8155bdaf6640bfcec206d543a152832d1737a225eb64edf7d9e4f912f0f04bac "https://ffmpeg.org/releases/$source_tar" "$source_tar"
fetch 7f4e94c4c3a22644d55d161c15c3c0cb4aae2373a83af87e460bb8c0af7058be https://github.com/mstorsjo/llvm-mingw/releases/download/20261215/llvm-mingw-20261215-ucrt-ubuntu-22.04-x86_64.tar.xz llvm-mingw.tar.xz
fetch 3e2725cfcb308642e1de289e749ad3aad90266d1d6db7f9261ed45ce8f3d734d https://archive.ubuntu.com/ubuntu/pool/universe/n/nasm/nasm_2.15.05-1_amd64.deb nasm.deb
fetch 54d4a5b9f2c82c37a5ce0bce9027c623aab5505437d87f12fa858ecf32d0b506 https://archive.ubuntu.com/ubuntu/pool/universe/m/meson/meson_0.61.2-1_all.deb meson.deb
fetch ca8aae8ac7efad41d1f96a7e227653bd62b24e89cc7ddb18cec262f1869877b2 https://archive.ubuntu.com/ubuntu/pool/universe/n/ninja-build/ninja-build_1.10.1-1_amd64.deb ninja-build.deb
if [[ -f "$repo/upstream-source/dav1d-1.6.0.tar.xz" ]]; then cp "$repo/upstream-source/dav1d-1.6.0.tar.xz" "$cache/"; fi
fetch bf6e056c1260cd0de03bacc41a49c738809750c7c3544ec2629070dc512562b7 https://download.videolan.org/pub/videolan/dav1d/1.6.0/dav1d-1.6.0.tar.xz dav1d-1.6.0.tar.xz
cd "$build"
tar -xJf "$cache/llvm-mingw.tar.xz" --strip-components=1
dpkg-deb -x "$cache/nasm.deb" .
tar -xJf "$cache/$source_tar"
export PATH="$build/bin:$build/usr/bin:$PATH"
export SOURCE_DATE_EPOCH=1704067200
dpkg-deb -x "$cache/meson.deb" .
dpkg-deb -x "$cache/ninja-build.deb" .
tar -xJf "$cache/dav1d-1.6.0.tar.xz"
export PYTHONPATH="$build/usr/lib/python3/dist-packages"
cat > cross.txt <<'CROSS'
[binaries]
c = 'x86_64-w64-mingw32-clang'
ar = 'x86_64-w64-mingw32-ar'
strip = 'x86_64-w64-mingw32-strip'
windres = 'x86_64-w64-mingw32-windres'
[host_machine]
system = 'windows'
cpu_family = 'x86_64'
cpu = 'x86_64'
endian = 'little'
CROSS
meson setup dav1d-build dav1d-1.6.0 --cross-file cross.txt --buildtype=release --default-library=static \
  --prefix="$build/dav" --libdir=lib -Denable_tests=false -Denable_tools=false --wrap-mode=nodownload
ninja -C dav1d-build -j8 install
export PKG_CONFIG_LIBDIR="$build/dav/lib/pkgconfig"
cd ffmpeg-8.1.4
./configure --arch=x86_64 --target-os=mingw32 --enable-cross-compile \
  --cross-prefix=x86_64-w64-mingw32- --cc=x86_64-w64-mingw32-clang --cxx=x86_64-w64-mingw32-clang++ \
  --disable-autodetect --disable-network --disable-doc --disable-debug --disable-everything \
  --enable-small --enable-static --disable-shared --disable-ffplay --disable-avdevice --enable-ffprobe --enable-ffmpeg \
  --pkg-config=pkg-config --enable-libdav1d --enable-protocol=file,pipe --enable-muxer=image2pipe,srt --enable-encoder=mjpeg,srt \
  --enable-filter=scale,format,transpose,rotate,hflip,vflip,trim,null,anull,atrim \
  --enable-parser=av1,h264,hevc,vp8,vp9,mpegvideo,mpeg4video,mjpeg,vc1,aac,mpegaudio,opus,ac3 \
  --enable-demuxer=mov,matroska,avi,flv,asf,mpegts,mpegps,mpegvideo,ogg,mxf \
  --enable-decoder=libdav1d,dnxhd,v210,v410,r210,h264,hevc,vp8,vp9,mpeg1video,mpeg2video,mpeg4,msmpeg4v2,msmpeg4v3,mjpeg,prores,qtrle,bmp,rawvideo,theora,wmv1,wmv2,wmv3,vc1,flv,h263,flv1,rv40,tscc2,fraps,ffv1,cfhd,msvideo1,movtext,subrip,ass,ssa,webvtt,text,aac,mp3,vorbis,opus,ac3,pcm_s16le \
  --extra-ldflags=-Wl,--no-insert-timestamp
make -j8 ffmpeg.exe ffprobe.exe
cp ffmpeg.exe ffprobe.exe COPYING.LGPLv2.1 "$dest/"
cp "$build/dav1d-1.6.0/COPYING" "$dest/COPYING.dav1d"
cp "$repo/scripts/Build-Media.sh" "$dest/"
