# Installs favo on Windows, with nothing but PowerShell.
#
#   irm https://favo.irwinarruda.com/install.ps1 | iex
#   $env:FAVO_VERSION = '0.22.0'; irm https://favo.irwinarruda.com/install.ps1 | iex
#
# FAVO_VERSION      the version to install, instead of the newest release
# FAVO_INSTALL_DIR  the folder to install into, instead of ~\.favo\bin
#
# Everything runs inside one block, so iex leaves no setting behind in your
# session, and a problem is a throw, because exit would close your terminal.
& {
  $ErrorActionPreference = 'Stop'
  $ProgressPreference = 'SilentlyContinue'
  [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12

  $releases = 'https://github.com/irwinarruda/favo-cli/releases/download'
  if ($env:FAVO_RELEASE_BASE_URL) { $releases = $env:FAVO_RELEASE_BASE_URL.TrimEnd('/') }
  $asset = 'favo-windows-x64.exe.gz'

  # A 32-bit PowerShell reports x86 and keeps the real one in the second variable.
  $arch = $env:PROCESSOR_ARCHITECTURE
  if ($env:PROCESSOR_ARCHITEW6432) { $arch = $env:PROCESSOR_ARCHITEW6432 }
  if ($arch -ne 'AMD64') { throw "favo: there is no favo for Windows on $arch. It runs on x64." }

  # GitHub sends releases/latest to the newest tag. Reading that address needs
  # no API call, so it has no rate limit.
  function Get-LatestVersion {
    $request = [Net.WebRequest]::Create(($releases -replace '/download$', '/latest'))
    $request.Method = 'HEAD'
    $request.AllowAutoRedirect = $false
    try {
      $response = $request.GetResponse()
    } catch {
      throw "favo: could not reach GitHub to find the newest release: $($_.Exception.GetBaseException().Message)"
    }
    try { $location = $response.Headers['Location'] } finally { $response.Close() }
    if ($location -notmatch '/tag/v([^/]+)$') { throw 'favo: could not find the newest release on GitHub.' }
    $Matches[1]
  }

  function Save-ReleaseFile($name, $path) {
    try {
      Invoke-WebRequest -UseBasicParsing -Uri "$releases/v$version/$name" -OutFile $path
    } catch {
      throw "favo: could not download $name from favo ${version}: $($_.Exception.Message)"
    }
  }

  function Expand-Gzip($from, $to) {
    $source = [IO.File]::OpenRead($from)
    try {
      $gzip = New-Object IO.Compression.GzipStream($source, [IO.Compression.CompressionMode]::Decompress)
      $target = [IO.File]::Create($to)
      try { $gzip.CopyTo($target) } finally { $target.Dispose(); $gzip.Dispose() }
    } finally {
      $source.Dispose()
    }
  }

  # An antivirus can hold a program for a moment after it first starts.
  function Move-Program($from, $to) {
    for ($attempt = 1; ; $attempt++) {
      try {
        [IO.File]::Move($from, $to)
        return
      } catch {
        if ($attempt -eq 10) { throw "favo: could not move $from to ${to}: $($_.Exception.GetBaseException().Message)" }
        Start-Sleep -Milliseconds 100
      }
    }
  }

  # Windows will not overwrite a program that is running, but it can rename one.
  # So the old favo steps aside, and the next install or update deletes it.
  function Install-Program($staged, $program) {
    $folder = Split-Path -Parent $program
    Get-ChildItem -LiteralPath $folder -Filter 'favo.exe.old*' | Remove-Item -Force -ErrorAction SilentlyContinue
    $aside = "$program.old.$([Guid]::NewGuid())"
    $isReplacing = Test-Path -LiteralPath $program
    if ($isReplacing) { Move-Program $program $aside }
    try {
      Move-Program $staged $program
    } catch {
      $failure = $_
      if ($isReplacing) {
        try { Move-Program $aside $program } catch { throw "$failure The favo you had is now $aside" }
      }
      throw $failure
    }
    if ($isReplacing) { Remove-Item -LiteralPath $aside -Force -ErrorAction SilentlyContinue }
  }

  # Read and written unexpanded, so an entry such as %JAVA_HOME%\bin stays one.
  function Add-ToUserPath($folder) {
    $key = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Environment', $true)
    try {
      $path = [string]$key.GetValue('Path', '', [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
      $folders = @($path -split ';' | Where-Object { $_ })
      $known = $folders | ForEach-Object { [Environment]::ExpandEnvironmentVariables($_).TrimEnd('\') }
      if ($known -notcontains $folder) {
        $key.SetValue('Path', (($folders + $folder) -join ';'), [Microsoft.Win32.RegistryValueKind]::ExpandString)
        # Clearing a variable that does not exist changes nothing, but it tells
        # open windows to read the environment again.
        [Environment]::SetEnvironmentVariable('FAVO_PATH_CHANGED', $null, 'User')
        Write-Output "Added $folder to your PATH."
      }
    } finally {
      $key.Dispose()
    }
  }

  $version = $env:FAVO_VERSION
  if (-not $version) { $version = Get-LatestVersion }
  $version = $version -replace '^v', ''
  if ($version -notmatch '^\d+\.\d+\.\d+$') { throw "favo: `"$version`" is not a version. Use one like 0.22.0." }

  $bin = Join-Path $HOME '.favo\bin'
  if ($env:FAVO_INSTALL_DIR) { $bin = $env:FAVO_INSTALL_DIR }
  $bin = (New-Item -ItemType Directory -Force -Path $bin).FullName.TrimEnd('\')
  $program = Join-Path $bin 'favo.exe'
  $staged = Join-Path $bin "favo.new.$([Guid]::NewGuid()).exe"
  $temporary = Join-Path ([IO.Path]::GetTempPath()) "favo-install-$([Guid]::NewGuid())"
  New-Item -ItemType Directory -Path $temporary | Out-Null

  try {
    Write-Output "Downloading favo $version for windows-x64..."
    $sums = Join-Path $temporary 'SHA256SUMS'
    $packed = Join-Path $temporary $asset
    Save-ReleaseFile 'SHA256SUMS' $sums
    Save-ReleaseFile $asset $packed

    $line = Get-Content -LiteralPath $sums | Where-Object { ($_ -split '\s+')[1] -eq $asset } | Select-Object -First 1
    if (-not $line) { throw "favo: favo $version publishes no hash for $asset, so it was not installed." }
    $expected = ($line -split '\s+')[0]
    $actual = (Get-FileHash -LiteralPath $packed -Algorithm SHA256).Hash
    if ($actual -ne $expected) { throw "favo: $asset does not match its published hash, so it was not installed." }

    Expand-Gzip $packed $staged
    $installed = & $staged --version
    if ($LASTEXITCODE -ne 0) { throw "favo: favo $version does not start on this computer, so it was not installed." }
    Install-Program $staged $program
    Write-Output "favo $installed is at $program"
  } finally {
    Remove-Item -LiteralPath $temporary -Recurse -Force -ErrorAction SilentlyContinue
    Remove-Item -LiteralPath $staged -Force -ErrorAction SilentlyContinue
  }

  Add-ToUserPath $bin
  if (($env:Path -split ';') -notcontains $bin) { $env:Path = "$env:Path;$bin" }
  $first = Get-Command favo -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($first -and $first.Source -ne $program) {
    Write-Output "Another favo comes first on your PATH: $($first.Source). Remove it to use this one."
  }

  Write-Output ''
  Write-Output 'Next:'
  Write-Output '  favo            open the comb'
  Write-Output '  favo add work   add an account'
  Write-Output '  favo update     update favo, here and on your other machines'
}
