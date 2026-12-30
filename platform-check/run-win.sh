set -euo pipefail
export WORKTREE="$(cygpath -w "$PWD")"
export HARNESS_DIR="$(cygpath -w "$RUNNER_TEMP/check")"
export OUT_DIR="$(cygpath -w "$RUNNER_TEMP/results")"
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
current=
select_build(){
  if test -n "$current"; then mv out "$RUNNER_TEMP/$current"; fi
  mv "$RUNNER_TEMP/$1" out
  current=$1
}
for name in head base; do
  select_build "$name"
  node "$HARNESS_DIR\\driver.cjs" "$name" 2>"$RUNNER_TEMP/$name-stderr.log" || {
    echo "Incomplete $name (exit $?)"
    tail -30 "$RUNNER_TEMP/$name-stderr.log" || true
  }
  echo "Completed $name"
done
