#!/usr/bin/env bash
# Sets up the local model for the "mask" Claude Code mod:
#   1. installs Ollama if it is missing (asks first)
#   2. makes sure the Ollama server is running
#   3. pulls the model if it is not there yet (asks first)
#   4. loads it once and checks that it answers
#   5. points the mask mod at it in ~/.claude/settings.json (asks first)
#
# Usage: ./install.sh [--model NAME] [--yes] [--no-settings] [--help]
set -euo pipefail

MODEL="gemma4:e2b"
ASSUME_YES=0
WRITE_SETTINGS=1
HOST="${OLLAMA_HOST_URL:-http://127.0.0.1:11434}"  # override only for tests
SETTINGS="${CLAUDE_SETTINGS:-$HOME/.claude/settings.json}"

say()  { printf '\033[1m==>\033[0m %s\n' "$*"; }
warn() { printf '\033[33mwarn:\033[0m %s\n' "$*" >&2; }
die()  { printf '\033[31merror:\033[0m %s\n' "$*" >&2; exit 1; }

usage() { sed -n '2,10p' "$0" | sed 's/^# \{0,1\}//'; exit 0; }

while [ $# -gt 0 ]; do
  case "$1" in
    --model) [ $# -ge 2 ] || die "--model needs a name"; MODEL="$2"; shift 2 ;;
    --yes|-y) ASSUME_YES=1; shift ;;
    --no-settings) WRITE_SETTINGS=0; shift ;;
    --help|-h) usage ;;
    *) die "unknown option: $1 (try --help)" ;;
  esac
done

# A cloud model would send your text off this machine: the mod refuses those too.
case "$MODEL" in
  *:cloud|*-cloud) die "'$MODEL' is a cloud model. Pick a local one (default: gemma4:e2b)." ;;
esac

confirm() { # confirm "question"
  [ "$ASSUME_YES" = 1 ] && return 0
  [ -t 0 ] || return 1
  local reply
  read -r -p "$1 [y/N] " reply || return 1
  case "$reply" in y|Y|yes|YES) return 0 ;; *) return 1 ;; esac
}

server_up() { curl -fsS --max-time 2 "$HOST/api/version" >/dev/null 2>&1; }

# 1) Ollama itself
if command -v ollama >/dev/null 2>&1; then
  say "Ollama found: $(command -v ollama)"
else
  say "Ollama is not installed."
  case "$(uname -s)" in
    Darwin)
      if command -v brew >/dev/null 2>&1; then
        confirm "Install Ollama with Homebrew (brew install ollama)?" || die "Ollama is required. Install it from https://ollama.com/download and run this script again."
        brew install ollama
      else
        die "Homebrew not found. Install Ollama from https://ollama.com/download (or install Homebrew), then run this script again."
      fi ;;
    Linux)
      confirm "Download and run the official installer (curl -fsSL https://ollama.com/install.sh | sh)? It may ask for sudo." \
        || die "Ollama is required. See https://ollama.com/download and run this script again."
      curl -fsSL https://ollama.com/install.sh | sh ;;
    *) die "Unsupported system ($(uname -s)). On Windows use WSL, or install from https://ollama.com/download and set the option by hand (see README)." ;;
  esac
  command -v ollama >/dev/null 2>&1 || die "Ollama still not on PATH after installing."
fi

# 2) the server
if server_up; then
  say "Ollama server is running."
else
  say "Starting the Ollama server (log: ${TMPDIR:-/tmp}/ollama-mask.log)..."
  nohup ollama serve >"${TMPDIR:-/tmp}/ollama-mask.log" 2>&1 &
  for _ in $(seq 1 30); do server_up && break; sleep 1; done
  server_up || die "Ollama server did not come up in 30 s. Check ${TMPDIR:-/tmp}/ollama-mask.log"
fi

# 3) the model
if ollama list 2>/dev/null | awk 'NR>1 {print $1}' | grep -qx "$MODEL"; then
  say "Model $MODEL is already pulled."
else
  confirm "Pull $MODEL now? (several GB; gemma4:e2b is about 7.5 GB)" || die "The model is required. Run: ollama pull $MODEL"
  ollama pull "$MODEL"
fi

# 4) load it once and check it answers
say "Loading $MODEL and checking that it answers..."
reply=$(curl -fsS --max-time 120 "$HOST/api/chat" -d "{\"model\":\"$MODEL\",\"stream\":false,\"think\":false,\"keep_alive\":\"30m\",\"options\":{\"temperature\":0,\"num_predict\":8},\"messages\":[{\"role\":\"user\",\"content\":\"Reply with the single word: ok\"}]}") \
  || die "The model did not answer. Try: ollama run $MODEL"
printf '%s' "$reply" | grep -q '"message"' || die "Unexpected answer from Ollama: ${reply:0:200}"
say "The model answers."

# 5) tell the mod to use it
if [ "$WRITE_SETTINGS" = 1 ]; then
  if ! command -v python3 >/dev/null 2>&1; then
    warn "python3 not found. Set the plugin option 'Local Ollama model' to $MODEL by hand."
  elif confirm "Set the mask option llmModel=$MODEL in $SETTINGS (a backup is kept next to it)?"; then
    mkdir -p "$(dirname "$SETTINGS")"
    [ -f "$SETTINGS" ] && cp "$SETTINGS" "$SETTINGS.bak-mask"
    python3 - "$SETTINGS" "$MODEL" <<'PY'
import json, os, sys
path, model = sys.argv[1], sys.argv[2]
data = json.load(open(path)) if os.path.exists(path) and os.path.getsize(path) else {}
cfg = data.setdefault("pluginConfigs", {})
for key in ("mask", "mask@mask-marketplace"):  # the key depends on how the mod is loaded
    cfg.setdefault(key, {}).setdefault("options", {})["llmModel"] = model
open(path, "w").write(json.dumps(data, ensure_ascii=False, indent=2) + "\n")
PY
    say "Saved. Backup: $SETTINGS.bak-mask"
  else
    warn "Skipped. Set the plugin option 'Local Ollama model' to $MODEL by hand."
  fi
fi

say "Done. In Claude Code run /reload-plugins, then send a message with a name to try it."
