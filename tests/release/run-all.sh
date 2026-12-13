#!/usr/bin/env bash
# Final release verification: the packaged build (dist/win-unpacked) + the real 9Router on this computer.
#
#   bash tests/release/run-all.sh                     # everything (~45 min)
#   ONLY="check-dist secret-scan" bash tests/release/run-all.sh   # only the named steps
#
# Run `npm run dist` first. One log per step in tests/artifacts/release/<step>.log (git-ignored) and a
# summary in tests/artifacts/release/SUMMARY.txt ("<step> exit=<code> <seconds>s", then ALL-DONE).
# Read the logs, not only the exit codes: the probes print what the agent did and the real outcome.
#
# The 9Router key is read from 9Router's own local database by nr-key.js into NINEROUTER_KEY for one
# step at a time: never printed, never passed in argv, never written to a file.
set -u
R="$(cd "$(dirname "$0")/../.." && pwd)"
T="$R/tests/release"
OUT="$R/tests/artifacts/release"
rm -rf "$OUT"; mkdir -p "$OUT"
cd "$R" || exit 9
SUMMARY="$OUT/SUMMARY.txt"
: > "$SUMMARY"
step() {
  local name="$1"; shift
  if [ -n "${ONLY:-}" ] && [[ " $ONLY " != *" $name "* ]]; then return 0; fi
  local t0=$(date +%s)
  "$@" > "$OUT/$name.log" 2>&1
  local code=$?
  echo "$name exit=$code $(( $(date +%s) - t0 ))s" >> "$SUMMARY"
}
nrkey() { node "$T/nr-key.js"; }
CLI="dist/win-unpacked/resources/core/piluzero.cmd"

# A spoken dictation sample made by the Windows speech synthesizer (English sentence, ~5 s).
VOICE="$OUT/voice-sample.wav"
make_voice() {
  powershell.exe -NoProfile -Command "Add-Type -AssemblyName System.Speech; \$s = New-Object System.Speech.Synthesis.SpeechSynthesizer; \$s.SetOutputToWaveFile('$(cygpath -w "$VOICE")'); \$s.Speak('Hello PILUSZERO, please open the downloads folder and list the newest files.'); \$s.Dispose()"
  [ -s "$VOICE" ] && echo "voice sample: $(wc -c < "$VOICE") bytes"
}

check_dist()  { node "$T/check-dist.js"; }
secret_scan() { NINEROUTER_KEY="$(nrkey)" node "$T/secret-scan.js" "$R"; }
r9_fast()     { NINEROUTER_KEY="$(nrkey)" node tests/real-9router.js --packaged best-fast --voice "$VOICE"; }
r9_reason()   { NINEROUTER_KEY="$(nrkey)" node tests/real-9router.js --packaged --auto best-reasoning; }
mem_app()     { NINEROUTER_KEY="$(nrkey)" node "$T/mem-app-probe.js" "$R" best-reasoning 6; }
cli_real()    { NINEROUTER_KEY="$(nrkey)" node "$T/cli-real.js" "$CLI" best-fast; }
bug_probe()   { NINEROUTER_KEY="$(nrkey)" node "$T/bug-probe.js" "$CLI" best-reasoning 6; }
chat_probe()  { NINEROUTER_KEY="$(nrkey)" node "$T/chat-app-probe.js" "$R" best-reasoning 5; }
studio_ai()   { NINEROUTER_KEY="$(nrkey)" node tests/ui/studio-ai.test.js --packaged; }

step check-dist     check_dist
step secret-scan    secret_scan
# The step most likely to find something comes first: a problem is known after 25 minutes instead of 75.
step studio-ai      studio_ai
step voice          make_voice
step core-bundled   "$R/dist/win-unpacked/resources/core/python.exe" -B -X utf8 -m unittest discover -s core/tests -t core/tests
step e2e            node -e "const r=require('./tests/run-one')(['tests/run-e2e.js','--packaged']);console.log(r.out);process.exit(r.ok?0:1)"
step ui             node tests/ui/all.js --packaged
step layout-stress  node -e "const r=require('./tests/run-one')(['tests/layout-stress.js','--packaged']);console.log(r.out);process.exit(r.ok?0:1)"
step monitor-fit    node -e "const r=require('./tests/run-one')(['tests/monitor-fit.js','--packaged']);console.log(r.out);process.exit(r.ok?0:1)"
step offline        node tests/offline-check.js --packaged
step real-ai-probe  node tests/real-ai-probe.js --packaged
step installer      node tests/installer-check.js
step 9r-best-fast   r9_fast
step 9r-reasoning   r9_reason
step mem-app        mem_app
step cli-real       cli_real
step bug-probe      bug_probe
step chat-probe     chat_probe
echo "ALL-DONE" >> "$SUMMARY"
cat "$SUMMARY"
