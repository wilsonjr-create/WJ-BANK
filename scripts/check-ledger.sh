#!/usr/bin/env bash
set -euo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
out="$(mktemp -d)"
trap 'rm -rf "$out"' EXIT
if command -v javac >/dev/null 2>&1; then
  compiler=(javac)
else
  compiler=(java -m jdk.compiler/com.sun.tools.javac.Main)
fi
"${compiler[@]}" -d "$out" "$root"/services/banking-core/src/main/java/eu/wjbank/core/ledger/*.java "$root"/services/banking-core/src/test/java/eu/wjbank/core/ledger/LedgerContractChecks.java
java -cp "$out" eu.wjbank.core.ledger.LedgerContractChecks
