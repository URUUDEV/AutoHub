param([int]$Port = 5080)
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
$localSdk = Join-Path $PSScriptRoot '../../work/tools/dotnet/dotnet.exe'
if (Get-Command dotnet -ErrorAction SilentlyContinue) { $sdk = (Get-Command dotnet).Source }
elseif (Test-Path -LiteralPath $localSdk) { $sdk = (Resolve-Path -LiteralPath $localSdk).Path }
else { throw 'Install the .NET 10 SDK, then run this script again.' }
$env:DOTNET_CLI_TELEMETRY_OPTOUT = '1'
$env:DOTNET_CLI_HOME = Join-Path $PSScriptRoot '../../work/dotnet-home'
$env:ASPNETCORE_ENVIRONMENT = 'Development'
if (!(Test-Path -LiteralPath './node_modules')) { & npm.cmd ci --no-fund; if ($LASTEXITCODE -ne 0) { throw 'npm ci failed.' } }
& npm.cmd run build
if ($LASTEXITCODE -ne 0) { throw 'Frontend build failed.' }
Write-Output "Open http://127.0.0.1:$Port and use owner@autohub.local with DemoOnly-2026!"
& $sdk run --project './server/AutoHub.Api.csproj' --no-launch-profile --urls "http://127.0.0.1:$Port"
