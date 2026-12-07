param([switch]$Seed, [switch]$Serve, [switch]$RefreshLicenseDrafts, [switch]$CheckLicenseDrafts)
$ErrorActionPreference = 'Stop'

$jtDocker = (Get-Command docker.exe -ErrorAction SilentlyContinue).Source
if (!$jtDocker) {
  $jtDocker = Join-Path $env:LOCALAPPDATA 'Programs/DockerDesktop/resources/bin/docker.exe'
}
$jtNode = (Get-Command node.exe).Source
$jtTest = Join-Path $PSScriptRoot 'fulfillment-test.mjs'

if ((& $jtDocker port jt-checkout-postgres 5432/tcp) -ne '127.0.0.1:54322' -or
    (& $jtDocker port jt-checkout-rest 3000/tcp) -ne '127.0.0.1:54331') {
  throw 'The isolated checkout database is unavailable.'
}

if ($Seed) {
  $jtSql = (& $jtNode $jtTest --seed) -join [Environment]::NewLine
  if ($LASTEXITCODE -ne 0 -or !$jtSql) { throw 'Could not generate local test fixtures.' }
  & $jtDocker exec jt-checkout-postgres psql -X -v ON_ERROR_STOP=1 -U postgres -d postgres -c $jtSql
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
}

if ($RefreshLicenseDrafts) {
  $jtSettingsQuery = "select jsonb_agg(jsonb_build_object('key',key,'version',version,'value',value) order by key) from jt_private.store_settings where key in ('license.basic','license.premium','license.unlimited');"
  $jtSettings = & $jtDocker exec jt-checkout-postgres psql -X -v ON_ERROR_STOP=1 -U postgres -d postgres -At -c $jtSettingsQuery
  if ($LASTEXITCODE -ne 0 -or !$jtSettings) { throw 'Could not read the local test license settings.' }
  $jtDraftGenerator = Join-Path $PSScriptRoot 'license-draft-sql.mjs'
  $jtDraftSql = ($jtSettings | & $jtNode $jtDraftGenerator) -join [Environment]::NewLine
  if ($LASTEXITCODE -ne 0 -or !$jtDraftSql) { throw 'Could not prepare the three local license drafts.' }
  $jtDraftSql | & $jtDocker exec -i jt-checkout-postgres psql -X -v ON_ERROR_STOP=1 -U postgres -d postgres -f -
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
}

$jtDb = (& $jtDocker inspect jt-checkout-postgres | ConvertFrom-Json)[0]
$jtJwt = ($jtDb.Config.Env | Where-Object { $_ -clike 'JWT_SECRET=*' }) -replace '^JWT_SECRET=', ''
if ($jtJwt.Length -lt 32) { throw 'The isolated database signing key is unavailable.' }

$jtProcessInfo = [System.Diagnostics.ProcessStartInfo]::new($jtNode)
$jtProcessInfo.UseShellExecute = $false
$jtProcessInfo.CreateNoWindow = $true
$jtProcessInfo.ArgumentList.Add($jtTest)
if ($Serve) { $jtProcessInfo.ArgumentList.Add('--serve') }
if ($CheckLicenseDrafts) { $jtProcessInfo.ArgumentList.Add('--check-license-drafts') }
$jtProcessInfo.Environment['JT_LOCAL_DATABASE_JWT_SECRET'] = $jtJwt
$jtProcess = [System.Diagnostics.Process]::Start($jtProcessInfo)

if ($Serve) {
  'Local checkout test: http://127.0.0.1:4194/'
} else {
  $jtProcess.WaitForExit()
  exit $jtProcess.ExitCode
}
