# Read Aloud hook launcher for Windows: `run.ps1 <kind>`, the hook's event on stdin.
# hooks.json loads this file as text, because the default execution policy refuses .ps1 files;
# so $PSScriptRoot is empty and every path comes from $env:CLAUDE_PLUGIN_ROOT. It never reads
# $input (that would re-encode the event): node inherits stdin directly. With no verified private
# Node yet, it starts the one-time download in the background (`run.ps1 --bootstrap`) and exits.
$platform = if ($env:READALOUD_TEST_PLATFORM) { $env:READALOUD_TEST_PLATFORM } else { [string][Environment]::OSVersion.Platform }
if ($platform -ne 'Win32NT') { exit 0 } # macOS/Linux with pwsh: run.sh does the work
if ($env:CLAUDE_PLUGIN_DATA -and (Test-Path (Join-Path $env:CLAUDE_PLUGIN_DATA 'uninstalled'))) { exit 0 }

$kind = $args[0]
$root = $env:CLAUDE_PLUGIN_ROOT
$base = if ($env:READALOUD_HOME) { $env:READALOUD_HOME } else { Join-Path $env:USERPROFILE '.claude\readaloud' }
# uninstalled (the plugin uninstall also deletes the stop marker above): a chat still open does nothing
$reg = Join-Path (Split-Path $base) 'plugins\installed_plugins.json'
if ((Test-Path $reg) -and -not (Select-String -Quiet -SimpleMatch '"readaloud@readaloud"' $reg)) { exit 0 }
$dist = if ($env:READALOUD_NODE_DIST) { $env:READALOUD_NODE_DIST } else { 'https://nodejs.org/dist' }
$manifest = Get-Content -Encoding UTF8 (Join-Path $root 'bin\node-manifest.txt')
$version = ($manifest | Where-Object { $_ -like 'version *' }) -replace '^version ', ''
$arch = switch ($env:PROCESSOR_ARCHITECTURE) { 'AMD64' { 'x64' } 'ARM64' { 'arm64' } default { 'unsupported' } }
$line = $manifest | Where-Object { $_ -like "win-$arch *" }
$file, $hash = if ($line) { ($line -split ' ')[1, 2] } else { '', '' }
$dir = Join-Path $base "node\$version"
$node = Join-Path $dir 'node.exe'
$lock = Join-Path $base 'node.lock'
$failed = Join-Path $base 'node-failed'

function Log($m) {
  New-Item -ItemType Directory -Force $base | Out-Null
  $line = "$([DateTime]::UtcNow.ToString('yyyy-MM-ddTHH:mm:ssZ')) $m`n"
  for ($i = 0; $i -lt 5; $i++) { try { [IO.File]::AppendAllText((Join-Path $base 'log.txt'), $line); return } catch { Start-Sleep -Milliseconds 50 } } # another process is writing
}
function Verified { $hash -and (Test-Path $node) -and ((Get-Content -Raw (Join-Path $dir '.verified') -ErrorAction SilentlyContinue) -eq $hash) }
function Fail($why, $m) { Set-Content -Encoding ASCII $failed $why; Log "setup: could not get Node.js ($why): $m. Retrying in 10 minutes." }
# the lock is a file holding the owner's PID (CreateNew is atomic; New-Item on a folder is not): held
# for its first minute (the PID may not be written yet), then while that process runs, never past 30 minutes
function LockHeld {
  if (-not (Test-Path $lock)) { return $false }
  $age = ((Get-Date) - (Get-Item $lock).LastWriteTime).TotalMinutes
  $owner = Get-Content $lock -ErrorAction SilentlyContinue
  return ($age -lt 1 -or ($age -lt 30 -and $owner -and (Get-Process -Id $owner -ErrorAction SilentlyContinue)))
}
# a stale lock is cleared by one process at a time, re-checked under a gate, so a second one can
# never delete the lock the first has just taken
function LockFree {
  if (LockHeld) { return $false }
  if (-not (Test-Path $lock)) { return $true }
  $gate = "$lock.takeover"
  if ((Test-Path $gate) -and (Get-Item $gate).LastWriteTime -lt (Get-Date).AddMinutes(-1)) { Remove-Item -Force $gate -ErrorAction SilentlyContinue } # left by a crash
  try { [IO.File]::Open($gate, 'CreateNew', 'Write').Close() } catch { return $false }
  if (-not (LockHeld)) { Remove-Item -Force $lock -ErrorAction SilentlyContinue }
  Remove-Item -Force $gate -ErrorAction SilentlyContinue
  return -not (LockHeld)
}

if ($kind -eq '--bootstrap') {
  New-Item -ItemType Directory -Force (Join-Path $base 'node') | Out-Null
  if (-not (LockFree)) { exit 0 }
  try { $f = [IO.File]::Open($lock, 'CreateNew', 'Write'); $b = [Text.Encoding]::ASCII.GetBytes("$PID"); $f.Write($b, 0, $b.Length); $f.Close() } catch { exit 0 }
  $tmp = Join-Path $base "node\.tmp-$PID"
  function Fetch {
    if (Verified) { return $false } # another bootstrap finished first
    if (-not $file) { Fail 'unsupported' "no Node.js build for Windows $env:PROCESSOR_ARCHITECTURE; install Node.js 24 and run install.mjs (see the README)"; return $false }
    Log "setup: getting Node.js $version for Read Aloud (about 30-50 MB, once)"
    New-Item -ItemType Directory -Force $tmp | Out-Null
    $zip = Join-Path $tmp $file
    & "$env:SystemRoot\System32\curl.exe" -fsSL --retry 2 -o $zip "$dist/$version/$file"
    if ($LASTEXITCODE -ne 0) { Fail 'network' "could not download $dist/$version/$file"; return $false }
    if ((Get-FileHash -Algorithm SHA256 $zip).Hash.ToLower() -ne $hash) { Fail 'checksum' "the download does not match nodejs.org's SHA-256; it was deleted"; return $false }
    & "$env:SystemRoot\System32\tar.exe" -xf $zip -C $tmp
    if ($LASTEXITCODE -ne 0) { Fail 'extract' "could not unpack $file (is the disk full?)"; return $false }
    Remove-Item -Recurse -Force $dir -ErrorAction SilentlyContinue
    try { Move-Item (Join-Path $tmp ($file -replace '\.zip$', '')) $dir -ErrorAction Stop } catch { Fail 'disk' 'could not move Node.js into place'; return $false }
    Set-Content -NoNewline -Encoding ASCII (Join-Path $dir '.verified') $hash
    Remove-Item -Force $failed -ErrorAction SilentlyContinue
    Log "setup: Node.js $version ready"
    return $true
  }
  try { $ok = Fetch } finally { Remove-Item -Recurse -Force $tmp, $lock -ErrorAction SilentlyContinue }
  # setup's own output goes to setup-output.txt (and its errors next to it), as run.sh does
  if ($ok) {
    $out = Join-Path $base 'setup-output.txt'
    $null | & $node (Join-Path $root 'plugin.mjs') --do-setup 2>&1 | ForEach-Object { [IO.File]::AppendAllText($out, "$_`n") }
  }
  exit 0
}

# a chat still running the plugin from before an update uses the newer verified Node it installed
function Newer {
  $pin = [version]$version.TrimStart('v')
  Get-ChildItem -Directory (Join-Path $base 'node') -Filter 'v*' -ErrorAction SilentlyContinue |
    Where-Object { $v = $_.Name.TrimStart('v') -as [version]; $v -and $v -gt $pin -and (Test-Path (Join-Path $_.FullName 'node.exe')) -and (Test-Path (Join-Path $_.FullName '.verified')) } |
    Sort-Object { [version]$_.Name.TrimStart('v') } -Descending | Select-Object -First 1
}
if (-not (Verified) -and ($n = Newer)) { $node = Join-Path $n.FullName 'node.exe' }
elseif (-not (Verified)) {
  # no verified private Node yet: fetch it in the background, unless one is coming or failed lately
  if ((Test-Path $failed) -and (Get-Item $failed).LastWriteTime -gt (Get-Date).AddMinutes(-10)) { exit 0 }
  if (-not (LockFree)) { exit 0 }
  # an encoded command needs no quoting, so a home folder with spaces is safe; the child inherits the env
  $load = '. ([scriptblock]::Create((Get-Content -Raw -Encoding UTF8 "$env:CLAUDE_PLUGIN_ROOT\bin\run.ps1"))) --bootstrap'
  $enc = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($load))
  Start-Process -WindowStyle Hidden powershell -ArgumentList '-NoProfile', '-EncodedCommand', $enc
  exit 0
}

& $node (Join-Path $root 'plugin.mjs') $kind
exit $LASTEXITCODE
