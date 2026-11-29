#!/usr/bin/env bash
set -euo pipefail
workspace="$(mktemp -d)"
trap 'rm -rf "$workspace"' EXIT
mkdir -p "$workspace/bin"
awk '/<<.REMOTE./ { capture=1; next } capture && /^          REMOTE$/ {exit} capture {sub(/^          /, ""); print}' \
  .github/workflows/deploy-service.yml > "$workspace/deploy.sh"
test -s "$workspace/deploy.sh"
bash -n "$workspace/deploy.sh"

cat > "$workspace/bin/sudo" <<'MOCK'
#!/usr/bin/env bash
shift
exec "$@"
MOCK
cat > "$workspace/bin/docker" <<'MOCK'
#!/usr/bin/env bash
set -euo pipefail
echo "$*" >> "$STATE_DIR/commands"
if [ "$1" = compose ]; then
  shift 3
  if [ "$1" = config ]; then
    if [ "$2" = --services ]; then printf 'frontend\nlanding\n';
    else printf 'aihub-frontend\naihub-landing:latest\n'; fi
    # Large output exposes consumers that close the pipe before Compose finishes.
    printf 'extra-service-%s\n' {1..8192}
  else
    if [ "${FAIL_UPDATE:-0}" = 1 ] && [ ! -f "$STATE_DIR/failed" ]; then
      touch "$STATE_DIR/failed"
      exit 1
    fi
    if [ "${SLOW_UPDATE:-0}" = 1 ]; then /bin/sleep 0.2; fi
    cp "$STATE_DIR/$IMAGE_NAME-latest" "$STATE_DIR/$IMAGE_NAME"
    if [ "${SLOW_UPDATE:-0}" = 1 ]; then /bin/sleep 0.2; fi
  fi
elif [ "$1" = inspect ]; then
  cat "$STATE_DIR/${!#}"
elif [ "$1" = image ]; then
  echo target-image
elif [ "$1" = tag ] && [[ "$3" = *:latest ]]; then
  printf '%s\n' "$2" > "$STATE_DIR/$IMAGE_NAME-latest"
fi
MOCK
cat > "$workspace/bin/curl" <<'MOCK'
#!/usr/bin/env bash
if [ "${FAIL_HEALTH:-0}" = 1 ] && grep -qx target-image "$STATE_DIR/$IMAGE_NAME"; then exit 1; fi
MOCK
printf '#!/usr/bin/env bash\nexit 0\n' > "$workspace/bin/sleep"
chmod +x "$workspace/bin/"*
export PATH="$workspace/bin:$PATH"
export IMAGE_TAG=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
export COMPOSE_FILE_B64=L3RtcC9jb21wb3NlLnltbA==

for image in aihub-frontend aihub-landing; do
  for scenario in success update-failure health-failure; do
    export STATE_DIR="$workspace/$image-$scenario" IMAGE_NAME="$image"
    mkdir -p "$STATE_DIR"
    printf 'previous-frontend\n' > "$STATE_DIR/aihub-frontend"
    printf 'previous-landing\n' > "$STATE_DIR/aihub-landing"
    export FAIL_UPDATE=0 FAIL_HEALTH=0
    if [ "$scenario" = update-failure ]; then export FAIL_UPDATE=1; fi
    if [ "$scenario" = health-failure ]; then export FAIL_HEALTH=1; fi
    status=0
    bash "$workspace/deploy.sh" > "$STATE_DIR/output" 2>&1 || status=$?
    other=aihub-landing; service=frontend
    if [ "$image" = aihub-landing ]; then other=aihub-frontend; service=landing; fi
    if [ "$scenario" = success ]; then
      test "$status" -eq 0
      grep -qx target-image "$STATE_DIR/$image"
    else
      test "$status" -ne 0
      grep -qx "previous-$service" "$STATE_DIR/$image"
      grep -q 'Previous image restored and verified' "$STATE_DIR/output"
    fi
    grep -qx "previous-${other#aihub-}" "$STATE_DIR/$other"
    if grep 'up -d ' "$STATE_DIR/commands" | grep -qv -- "--force-recreate $service$"; then
      echo 'Deployment attempted to recreate another service' >&2
      exit 1
    fi
    echo "PASS $image $scenario"
  done
done

export STATE_DIR="$workspace/concurrent" FAIL_UPDATE=0 FAIL_HEALTH=0 SLOW_UPDATE=1
mkdir -p "$STATE_DIR"
printf 'previous-frontend\n' > "$STATE_DIR/aihub-frontend"
printf 'previous-landing\n' > "$STATE_DIR/aihub-landing"
IMAGE_NAME=aihub-frontend bash "$workspace/deploy.sh" > "$STATE_DIR/frontend-output" 2>&1 &
frontend_pid=$!
IMAGE_NAME=aihub-landing bash "$workspace/deploy.sh" > "$STATE_DIR/landing-output" 2>&1 &
landing_pid=$!
wait "$frontend_pid"
wait "$landing_pid"
grep -qx target-image "$STATE_DIR/aihub-frontend"
grep -qx target-image "$STATE_DIR/aihub-landing"
echo 'PASS concurrent releases serialize on the shared lock'

export IMAGE_NAME=unsupported
if bash "$workspace/deploy.sh" >/dev/null 2>&1; then
  echo 'Unsupported image was accepted' >&2
  exit 1
fi
echo 'PASS unsupported image rejected'
