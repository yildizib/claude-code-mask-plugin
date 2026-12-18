#!/usr/bin/env bash
# Isolated tests for install.sh: a fake Ollama (stub command + local HTTP server on a free
# port), a temp HOME and a temp settings file. Nothing is installed, pulled or touched outside
# the temp dir, and the real Ollama (port 11434) is never contacted.
set -uo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
WORK="$(mktemp -d)"
PIDS=()
SRV=
cleanup() { for p in "${PIDS[@]:-}"; do [ -n "$p" ] && kill "$p" 2>/dev/null; done; pkill -f "fake_server.py $PORT" 2>/dev/null; rm -rf "$WORK"; }
trap cleanup EXIT

PASS=0; FAIL=0
ok()   { PASS=$((PASS+1)); printf '  ok   %s\n' "$1"; }
bad()  { FAIL=$((FAIL+1)); printf '  FAIL %s\n' "$1"; [ -n "${2:-}" ] && printf '       %s\n' "$2"; }
check() { # check "name" cmd...
  local name="$1"; shift
  if "$@" >/dev/null 2>&1; then ok "$name"; else bad "$name"; fi
}

PORT=$(python3 -c 'import socket;s=socket.socket();s.bind(("127.0.0.1",0));print(s.getsockname()[1]);s.close()')
BIN="$WORK/bin"; mkdir -p "$BIN" "$WORK/home/.claude"
for tool in bash sh env nohup cmp ls python3 curl awk sed grep seq sleep cat cp mkdir dirname uname tr head mktemp rm date; do
  src="$(command -v "$tool" 2>/dev/null)"; [ -n "$src" ] && ln -sf "$src" "$BIN/$tool"
done
LOG="$WORK/calls.log"; : > "$LOG"

# Stub ollama: `list` reads $WORK/models, `pull` appends, `serve` starts the fake server.
cat > "$WORK/ollama-stub" <<STUB
#!/usr/bin/env bash
echo "ollama \$*" >> "$LOG"
case "\$1" in
  list) echo "NAME ID SIZE MODIFIED"; cat "$WORK/models" 2>/dev/null ;;
  pull) echo "\$2 abc 1GB now" >> "$WORK/models"; echo pulled ;;
  serve) nohup python3 "$ROOT/test/fake_server.py" $PORT >/dev/null 2>&1 & ;;
esac
STUB
chmod +x "$WORK/ollama-stub"
cat > "$BIN/brew" <<STUB
#!/usr/bin/env bash
echo "brew \$*" >> "$LOG"
cp "$WORK/ollama-stub" "$BIN/ollama"
STUB
chmod +x "$BIN/brew"

run() { # run [env...] -- args ; output in $WORK/out, status in $RC
  : > "$WORK/out"
  env PATH="$BIN" HOME="$WORK/home" OLLAMA_HOST_URL="http://127.0.0.1:$PORT" CLAUDE_SETTINGS="$WORK/settings.json" "$@" \
    > "$WORK/out" 2>&1 < /dev/null
  RC=$?
}
reset() { : > "$LOG"; rm -f "$WORK/models" "$BIN/ollama" "$WORK/settings.json" "$WORK/settings.json.bak-mask"; }
start_server() { python3 "$ROOT/test/fake_server.py" "$PORT" >/dev/null 2>&1 & SRV=$!; PIDS+=("$SRV"); sleep 1; }
stop_server()  { [ -n "$SRV" ] && { kill "$SRV" 2>/dev/null; wait "$SRV" 2>/dev/null; }; pkill -f "fake_server.py $PORT" 2>/dev/null; sleep 0.3; }

echo "1. syntax and options"
check "bash -n install.sh" bash -n "$ROOT/install.sh"
reset; run bash "$ROOT/install.sh" --help;            check "--help exits 0 and prints usage" bash -c "[ $RC = 0 ] && grep -q 'Usage:' '$WORK/out'"
reset; run bash "$ROOT/install.sh" --bogus;           check "unknown option fails" bash -c "[ $RC != 0 ] && grep -q 'unknown option' '$WORK/out'"
reset; run bash "$ROOT/install.sh" --model;           check "--model without a name fails" bash -c "[ $RC != 0 ]"
reset; run bash "$ROOT/install.sh" --model x:cloud --yes; check "cloud model refused (:cloud)" bash -c "[ $RC != 0 ] && grep -q 'cloud model' '$WORK/out'"
reset; run bash "$ROOT/install.sh" --model x-cloud --yes; check "cloud model refused (-cloud)" bash -c "[ $RC != 0 ] && grep -q 'cloud model' '$WORK/out'"

echo "2. nothing installed, no terminal: it must not install by itself"
reset; mv "$BIN/brew" "$WORK/brew.off"; run bash "$ROOT/install.sh"; mv "$WORK/brew.off" "$BIN/brew"
check "no brew + no ollama: clear error" bash -c "[ $RC != 0 ] && grep -q 'Homebrew not found' '$WORK/out'"
reset; cp "$WORK/ollama-stub" "$BIN/ollama"; run bash "$ROOT/install.sh"
check "no tty and no --yes: refuses to pull" bash -c "[ $RC != 0 ] && grep -q 'ollama pull' '$WORK/out' && ! grep -q '^ollama pull' '$LOG'"

echo "3. Ollama missing, Homebrew present, --yes (server not running yet)"
reset; stop_server
run bash "$ROOT/install.sh" --yes
check "brew install ollama was called"            grep -q '^brew install ollama' "$LOG"
check "ollama serve was started"                  grep -q '^ollama serve' "$LOG"
check "model pulled"                              grep -q '^ollama pull gemma4:e2b' "$LOG"
check "finished with exit 0"                      bash -c "[ $RC = 0 ] && grep -q 'The model answers' '$WORK/out'"
check "settings written: mask"                    python3 -c "import json;d=json.load(open('$WORK/settings.json'));assert d['pluginConfigs']['mask']['options']['llmModel']=='gemma4:e2b'"
check "settings written: mask@mask-marketplace"   python3 -c "import json;d=json.load(open('$WORK/settings.json'));assert d['pluginConfigs']['mask@mask-marketplace']['options']['llmModel']=='gemma4:e2b'"
stop_server

echo "4. everything present, server running: no install, no pull"
reset; cp "$WORK/ollama-stub" "$BIN/ollama"; echo "gemma4:e2b abc 1GB now" > "$WORK/models"; start_server
run bash "$ROOT/install.sh" --yes
check "exit 0"                         bash -c "[ $RC = 0 ]"
check "no brew call"                   bash -c "! grep -q '^brew' '$LOG'"
check "no pull call"                   bash -c "! grep -q '^ollama pull' '$LOG'"
check "no serve call"                  bash -c "! grep -q '^ollama serve' '$LOG'"

echo "5. settings file handling (existing content kept, backup, idempotent)"
reset; cp "$WORK/ollama-stub" "$BIN/ollama"; echo "gemma4:e2b abc 1GB now" > "$WORK/models"
echo '{"theme":"dark","pluginConfigs":{"other":{"options":{"a":1}}}}' > "$WORK/settings.json"
run bash "$ROOT/install.sh" --yes
check "theme kept"                     python3 -c "import json;assert json.load(open('$WORK/settings.json'))['theme']=='dark'"
check "other plugin config kept"       python3 -c "import json;assert json.load(open('$WORK/settings.json'))['pluginConfigs']['other']['options']['a']==1"
check "backup written, holds the old file" python3 -c "import json;d=json.load(open('$WORK/settings.json.bak-mask'));assert 'mask' not in d['pluginConfigs']"
cp "$WORK/settings.json" "$WORK/first.json"; run bash "$ROOT/install.sh" --yes
check "second run changes nothing"     cmp -s "$WORK/settings.json" "$WORK/first.json"
reset; cp "$WORK/ollama-stub" "$BIN/ollama"; echo "gemma4:e2b abc 1GB now" > "$WORK/models"
run bash "$ROOT/install.sh" --yes
check "creates a missing settings file" python3 -c "import json;json.load(open('$WORK/settings.json'))"
reset; cp "$WORK/ollama-stub" "$BIN/ollama"; echo "gemma4:e2b abc 1GB now" > "$WORK/models"
echo '{ not json' > "$WORK/settings.json"; run bash "$ROOT/install.sh" --yes
check "broken settings: fails and leaves the file as it was" bash -c "[ $RC != 0 ] && [ \"\$(cat '$WORK/settings.json')\" = '{ not json' ]"
reset; cp "$WORK/ollama-stub" "$BIN/ollama"; echo "gemma4:e2b abc 1GB now" > "$WORK/models"
run bash "$ROOT/install.sh" --yes --no-settings
check "--no-settings writes nothing"   bash -c "[ $RC = 0 ] && [ ! -f '$WORK/settings.json' ]"
reset; cp "$WORK/ollama-stub" "$BIN/ollama"; echo "gemma4:e2b abc 1GB now" > "$WORK/models"
run bash "$ROOT/install.sh" --yes --model "mistral:7b"
check "--model is pulled/used and written" bash -c "grep -q '^ollama pull mistral:7b' '$LOG' && python3 -c \"import json;assert json.load(open('$WORK/settings.json'))['pluginConfigs']['mask']['options']['llmModel']=='mistral:7b'\""
stop_server

echo "6. the model does not answer properly"
reset; cp "$WORK/ollama-stub" "$BIN/ollama"; echo "gemma4:e2b abc 1GB now" > "$WORK/models"
FAKE_BAD=1 python3 "$ROOT/test/fake_server.py" "$PORT" >/dev/null 2>&1 & BADPID=$!; PIDS+=("$BADPID"); sleep 1
run bash "$ROOT/install.sh" --yes
check "bad answer: fails, writes no settings" bash -c "[ $RC != 0 ] && grep -q 'Unexpected answer' '$WORK/out' && [ ! -f '$WORK/settings.json' ]"
kill "$BADPID" 2>/dev/null; wait "$BADPID" 2>/dev/null; pkill -f "fake_server.py $PORT" 2>/dev/null

echo "7. unsupported system"
reset; rm -f "$BIN/uname"; cat > "$BIN/uname" <<'STUB'
#!/usr/bin/env bash
echo MINGW64_NT
STUB
chmod +x "$BIN/uname"; run bash "$ROOT/install.sh" --yes
check "unsupported OS: clear error"    bash -c "[ $RC != 0 ] && grep -q 'Unsupported system' '$WORK/out'"

echo
echo "passed: $PASS, failed: $FAIL"
[ "$FAIL" = 0 ]
