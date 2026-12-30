[CmdletBinding()]
param([Parameter(Mandatory=$true)][string[]]$Path)
$ErrorActionPreference = 'Stop'
# Explicit custom scans are required because hosted Windows images may have broad
# default exclusions. No binaries being investigated are ever executed by this script.
$platform = Join-Path $env:ProgramData 'Microsoft\Windows Defender\Platform'
$scanner = Get-ChildItem -LiteralPath $platform -Directory -ErrorAction SilentlyContinue |
    Sort-Object Name -Descending |
    ForEach-Object { Join-Path $_.FullName 'MpCmdRun.exe' } |
    Where-Object { Test-Path -LiteralPath $_ -PathType Leaf } |
    Select-Object -First 1
if (-not $scanner) {
    $scanner = Join-Path $env:ProgramFiles 'Windows Defender\MpCmdRun.exe'
}
if (-not (Test-Path -LiteralPath $scanner -PathType Leaf)) {
    throw 'Microsoft Defender command-line scanner unavailable; cannot clear the artifact.'
}
$signature = Get-AuthenticodeSignature -LiteralPath $scanner
if ($signature.Status -ne 'Valid') { throw 'Defender scanner signature is not valid.' }
$status = Get-MpComputerStatus
if (-not $status.AMServiceEnabled -or -not $status.AntivirusEnabled) {
    # Enable protection on the disposable GitHub runner only; never modify a user's PC.
    & $scanner -WdEnable
    if ($LASTEXITCODE -ne 0) { throw 'Could not enable Microsoft Defender on the runner.' }
    $status = Get-MpComputerStatus
}
if (-not $status.AMServiceEnabled -or -not $status.AntivirusEnabled) {
    throw 'Defender service is not active; scan cannot be trusted.'
}
& $scanner -SignatureUpdate
if ($LASTEXITCODE -ne 0) { throw 'Defender signature update failed.' }
$status = Get-MpComputerStatus
if (-not $status.AntivirusSignatureVersion -or $status.AntivirusSignatureAge -gt 2) {
    throw 'Defender intelligence is absent or older than two days.'
}
Write-Host "Defender engine $($status.AMEngineVersion), intelligence $($status.AntivirusSignatureVersion)"
foreach ($item in $Path) {
    $file = Get-Item -LiteralPath $item
    if ($file.PSIsContainer -or $file.Length -le 0) { throw "Expected a non-empty file: $item" }
    $before = (Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash
    Write-Host "Scanning $($file.Name) SHA256 $before"
    # This explicit custom scan ignores the runner's file exclusions and scans
    # archives. It reports detections without modifying the evidence file; the
    # pipeline blocks on every nonzero exit code (detection OR scanning error).
    & $scanner -Scan -ScanType 3 -File $file.FullName -DisableRemediation
    if ($LASTEXITCODE -ne 0) { throw "Defender flagged the file or failed to scan: $($file.Name) (exit $LASTEXITCODE)" }
    if ((Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash -ne $before) {
        throw 'Artifact bytes changed during the scan.'
    }
    $auth = Get-AuthenticodeSignature -LiteralPath $file.FullName
    Write-Host "Scan completed: $($file.Name); Authenticode status $($auth.Status)"
}
