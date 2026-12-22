$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$src = Join-Path $root 'services/banking-core/src/main/java/eu/wjbank/core/ledger'
$test = Join-Path $root 'services/banking-core/src/test/java/eu/wjbank/core/ledger/LedgerContractChecks.java'
$out = Join-Path ([System.IO.Path]::GetTempPath()) ("wjbank-ledger-" + [Guid]::NewGuid().ToString())
New-Item -ItemType Directory $out -Force | Out-Null
try {
    $files = (Get-ChildItem $src -Filter '*.java').FullName
    javac -d $out @files $test
    if ($LASTEXITCODE -ne 0) { throw "Compilation failed: $LASTEXITCODE" }
    java -cp $out eu.wjbank.core.ledger.LedgerContractChecks
    if ($LASTEXITCODE -ne 0) { throw "Test failed: $LASTEXITCODE" }
} finally {
    Remove-Item -LiteralPath $out -Recurse -Force
}
