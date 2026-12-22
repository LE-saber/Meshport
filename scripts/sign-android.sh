#!/usr/bin/env bash
set -euo pipefail
umask 077
keydir=${1:?key directory}
apkdir=${2:?unsigned APK directory}
test -s "$keydir/release.p12"
test -s "$keydir/password"
expected=$(sha256sum "$keydir/release.cer" | cut -d' ' -f1)
mkdir -p "$apkdir/signed"
for src in "$apkdir"/*-unsigned.apk; do
  test -s "$src"
  name=$(basename "$src" -unsigned.apk)
  name=${name%-release}
  dest="$apkdir/signed/$name.apk"
  apksigner sign --ks "$keydir/release.p12" --ks-type PKCS12 --ks-key-alias meshport --ks-pass "file:$keydir/password" --key-pass "file:$keydir/password" --out "$dest" "$src"
  result=$(apksigner verify --print-certs "$dest")
  grep -Fq "Signer #1 certificate SHA-256 digest: $expected" <<<"$result"
  sha256sum "$dest"
done
