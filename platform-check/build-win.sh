set -euo pipefail
d=$RUNNER_TEMP/check
out=$RUNNER_TEMP/results
CSC="/c/Windows/Microsoft.NET/Framework64/v4.0.30319/csc.exe"
test -x "$CSC"
d_win=$(cygpath -w "$d")
MSYS_NO_PATHCONV=1 "$CSC" -nologo -optimize+ "-out:${d_win}\\stub.exe" "${d_win}\\stub.cs"

cd "$RUNNER_TEMP"
curl -fsSL --retry 2 -o setup.exe https://github.com/stablyai/orca-hourly/releases/download/v1.4.328-hourly.202612300301/orca-windows-setup.exe
echo '52689d9e94aeed78da05eacc97fe1a1ea300961583b218675256096f5b171964  setup.exe' | sha256sum -c -
SEVENZ="/c/Program Files/7-Zip/7z.exe"
test -x "$SEVENZ"
rm -rf win-ext1 win-ext2
"$SEVENZ" x -y -owin-ext1 setup.exe '$PLUGINSDIR/app-64.7z' >/dev/null
"$SEVENZ" x -y -owin-ext2 win-ext1/'$PLUGINSDIR'/app-64.7z 'resources/bin/orca-terminal-host.exe' >/dev/null
test -f win-ext2/resources/bin/orca-terminal-host.exe
cp win-ext2/resources/bin/orca-terminal-host.exe "$RUNNER_TEMP/orca-terminal-host.exe"
sha256sum setup.exe "$RUNNER_TEMP/orca-terminal-host.exe" > "$out/checksums"

cd "$GITHUB_WORKSPACE"
dest=native/orca-terminal-host/.build/win32-x64/orca-terminal-host.exe
mkdir -p "$(dirname "$dest")"
cp "$RUNNER_TEMP/orca-terminal-host.exe" "$dest"
cmp "$RUNNER_TEMP/orca-terminal-host.exe" "$dest"
sha256sum "$dest" >> "$out/checksums"

git fetch --quiet --depth=1 https://github.com/stablyai/orca.git "$1"
for name in base head; do
  if [ "$name" = base ]; then
    git checkout -q --detach "$1"
  else
    git checkout -q --detach "$2"
  fi
  git rev-parse HEAD >> "$out/checksums"
  if ! ORCA_UNMINIFIED_MAIN=1 pnpm run build:electron-vite --mode e2e > "$RUNNER_TEMP/build-$name.log" 2>&1; then
    tail -30 "$RUNNER_TEMP/build-$name.log"
    exit 1
  fi
  node "$d/instrument-plan.mjs" "$GITHUB_WORKSPACE/out/main" "$name"
  mv out "$RUNNER_TEMP/$name"
done
