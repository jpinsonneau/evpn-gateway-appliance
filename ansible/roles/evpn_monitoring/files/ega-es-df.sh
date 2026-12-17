#!/usr/bin/env bash
# Draft CORENET-7763 producer: report every local Ethernet segment's designated-
# forwarder role and DF eligibility through node-exporter's textfile collector.
# Eligibility is computed here because zebra reports a down segment as non-DF and
# a bypassed or not-ready one as DF; the alert must count only members that are
# oper up, ready for BGP and not in bypass.
set -euo pipefail

prom_file="${EGA_ES_DF_PROM:-/var/lib/node_exporter/textfile/ega_es_df.prom}"
tmp_file="${prom_file}.tmp"
interval="${EGA_ES_DF_INTERVAL:-30}"

mkdir -p "$(dirname "$prom_file")"

# Reuse the FRR container's vtysh; an empty or failing read leaves the previous
# series in place and flips probe_success to 0, so the alert sees staleness
# rather than a false non-DF vote.
if json="$(timeout 10 podman exec frr vtysh -c 'show evpn es detail json' 2>/dev/null)" \
  && [ -n "$json" ]; then
  probe_success=1
else
  json='[]'
  probe_success=0
fi

export json probe_success

# One line per local segment: esi<TAB>df<TAB>eligible
readarray -t segments < <(
  python3 - "$json" <<'PY'
import json, os, sys

try:
    es_list = json.loads(sys.argv[1])
except json.JSONDecodeError:
    es_list = []

# show evpn es detail json: a list of local Ethernet segments with their flags.
# df/nonDF is zebra's view; eligibility is our own computation from the flags.
for es in es_list:
    flags = set(es.get("flags", []))
    if "local" not in flags:
        continue
    df = 1 if "df" in flags else 0
    eligible = 1 if {"operUp", "readyForBgp"} <= flags and "esBypass" not in flags else 0
    print(f"{es['esi']}\t{df}\t{eligible}")
PY
)

{
  echo "# HELP ega_evpn_es_df This VTEP is the designated forwarder of the Ethernet segment (1) or not (0)."
  echo "# TYPE ega_evpn_es_df gauge"
  echo "# HELP ega_evpn_es_eligible DF eligibility: oper up, ready for BGP and not in bypass."
  echo "# TYPE ega_evpn_es_eligible gauge"
  echo "# HELP ega_evpn_es_probe_success The last DF-state read and parse succeeded (1) or not (0)."
  echo "# TYPE ega_evpn_es_probe_success gauge"
  for segment in "${segments[@]}"; do
    IFS=$'\t' read -r esi df eligible <<< "$segment"
    printf 'ega_evpn_es_df{esi="%s"} %s\n' "$esi" "$df"
    printf 'ega_evpn_es_eligible{esi="%s"} %s\n' "$esi" "$eligible"
  done
  printf 'ega_evpn_es_probe_success %s\n' "$probe_success"
} > "$tmp_file"

chmod 0644 "$tmp_file"
mv "$tmp_file" "$prom_file"
