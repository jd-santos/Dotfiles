#!/usr/bin/env bash
set -euo pipefail

script="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/bin/pi"
fixture="$(mktemp -d)"
trap 'rm -rf "$fixture"' EXIT
mkdir "$fixture/bin"
for tool in bash dirname basename sleep; do
  ln -s "$(command -v "$tool")" "$fixture/bin/$tool"
done

cat > "$fixture/real-pi" <<'EOF'
#!/usr/bin/env bash
set -eu
[[ "${OPENROUTER_API_KEY-unset}" == "$EXPECT_OPENROUTER" ]]
[[ "${PARALLEL_API_KEY-unset}" == "$EXPECT_PARALLEL" ]]
[[ "${OP_BIOMETRIC_UNLOCK_ENABLED-unset}" == "$EXPECT_BIOMETRIC" ]]
[[ "$#" == 2 && "$1" == 'arg with spaces' && "$2" == '--flag' ]]
printf 'launched\n'
exit 42
EOF
cat > "$fixture/bin/op" <<'EOF'
#!/usr/bin/env bash
set -eu
[[ "$#" == 2 && "$1" == read ]]
if IFS= read -r ignored; then exit 1; fi
printf '%s\n' called >> "$FIXTURE/calls"
printf 'raw resolver diagnostics: %s\n' "$2" >&2
case "$2" in
  op://openrouter) printf 'dummy-openrouter\n' ;;
  op://parallel) printf 'dummy-parallel\n' ;;
  op://failure) printf 'dummy-partial\n'; exit 1 ;;
  op://empty) ;;
  op://stall)
    trap '' TERM
    sleep 30 &
    printf '%s\n' "$!" >> "$FIXTURE/children"
    # Exit while the child still holds stdout open.
    exit 0
    ;;
  *) exit 2 ;;
esac
EOF
chmod 700 "$fixture/real-pi" "$fixture/bin/op"

run_pi() {
  local openrouter="$1" parallel="$2" biometric="$3" status=0
  shift 3
  env -i PATH="$fixture/bin" PI_REAL_BIN="$fixture/real-pi" FIXTURE="$fixture" \
    EXPECT_OPENROUTER="$openrouter" EXPECT_PARALLEL="$parallel" EXPECT_BIOMETRIC="$biometric" \
    "$@" "$BASH" -x "$script" 'arg with spaces' --flag \
    > "$fixture/stdout" 2> "$fixture/stderr" <<< 'not for op' || status=$?
  if [[ "$status" != 42 || "$(<"$fixture/stdout")" != launched ]]; then
    printf 'fake Pi did not launch with the expected environment or arguments (status %s)\n' "$status" >&2
    exit 1
  fi
  if grep -Eq 'dummy-|op://|raw resolver diagnostics' "$fixture/stdout" "$fixture/stderr"; then
    printf 'wrapper leaked fixture values or diagnostics\n' >&2
    exit 1
  fi
}

warns() { grep -Fq "pi wrapper: $1 unavailable ($2" "$fixture/stderr"; }
no_provider_warning() { ! grep -Fq "pi wrapper: $1 unavailable" "$fixture/stderr"; }
no_warning() { ! grep -Fq 'pi wrapper:' "$fixture/stderr"; }

run_pi dummy-existing-openrouter dummy-existing-parallel unset \
  OPENROUTER_API_KEY=dummy-existing-openrouter PARALLEL_API_KEY=dummy-existing-parallel
no_warning
[[ ! -e "$fixture/calls" ]]
run_pi unset unset unset PARALLEL_API_KEY=''
warns OPENROUTER_API_KEY 'not set or empty'
warns PARALLEL_API_KEY 'not set or empty'
run_pi unset dummy-existing-parallel unset OPENROUTER_API_KEY=op://openrouter PARALLEL_API_KEY=dummy-existing-parallel
warns OPENROUTER_API_KEY 'compatible timeout is unavailable'
[[ ! -e "$fixture/calls" ]]

if [[ "$OSTYPE" == darwin* ]]; then
  run_pi unset unset true HERDR_ENV=1
  run_pi unset unset unset HERDR_ENV=0
  run_pi unset unset false HERDR_ENV=1 OP_BIOMETRIC_UNLOCK_ENABLED=false
  run_pi unset unset true HERDR_ENV=1 OP_BIOMETRIC_UNLOCK_ENABLED=true
fi

timer=''
for candidate in gtimeout timeout; do
  path="$(type -P "$candidate")" || continue
  if [[ "$OSTYPE" == darwin* && "$path" -ef /usr/bin/timeout ]] ||
    { version="$("$path" --version 2>/dev/null)" && [[ "$version" == *'(GNU coreutils)'* ]]; }; then
    timer="$path"
    break
  fi
done
if [[ -z "$timer" ]]; then
  echo 'Pi wrapper basic tests passed (bounded lookup tests require GNU or macOS timeout)'
  exit 0
fi
ln -s "$timer" "$fixture/bin/timeout"

run_pi dummy-openrouter dummy-parallel unset OPENROUTER_API_KEY=op://openrouter PARALLEL_API_KEY=op://parallel
no_warning
run_pi unset unset unset OPENROUTER_API_KEY=op://failure PARALLEL_API_KEY=op://empty
warns OPENROUTER_API_KEY '1Password lookup failed'
warns PARALLEL_API_KEY '1Password lookup failed'

started=$SECONDS
run_pi unset dummy-parallel unset HC_TERMINAL_ID=fake OPENROUTER_API_KEY=op://stall PARALLEL_API_KEY=op://parallel
warns OPENROUTER_API_KEY '1Password lookup failed'
no_provider_warning PARALLEL_API_KEY
run_pi dummy-openrouter unset unset SSH_CONNECTION=fake OPENROUTER_API_KEY=op://openrouter PARALLEL_API_KEY=op://stall
warns PARALLEL_API_KEY '1Password lookup failed'
no_provider_warning OPENROUTER_API_KEY
run_pi unset unset unset OPENROUTER_API_KEY=op://stall PARALLEL_API_KEY=op://stall
warns OPENROUTER_API_KEY '1Password lookup failed'
warns PARALLEL_API_KEY '1Password lookup failed'
[[ "$((SECONDS - started))" -lt 12 ]]
while IFS= read -r child; do
  # An orphaned child can remain a zombie until its new parent reaps it.
  state="$(ps -o stat= -p "$child")" || continue
  [[ "$state" == *Z* ]]
done < "$fixture/children"

mv "$fixture/bin/op" "$fixture/op-disabled"
run_pi unset unset unset OPENROUTER_API_KEY=op://openrouter PARALLEL_API_KEY=op://parallel
warns OPENROUTER_API_KEY 'op is not on PATH'
warns PARALLEL_API_KEY 'op is not on PATH'
echo 'Pi wrapper tests passed'
