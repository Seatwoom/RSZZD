param(
    [int]$StorageNodes = 4,
    [int]$BaseStoragePort = 19101,
    [int]$CoordinatorPort = 19000,
    [int]$EdgePort = 18443,
    [int]$FrontendPort = 15173
)

$ErrorActionPreference = 'Stop'
$Root = $PSScriptRoot

$EnvFilePath = Join-Path $PSScriptRoot ".env"

$EnvLines = Get-Content $EnvFilePath
foreach ($line in $EnvLines) {
    if ($line -match '=' -and -not $line.StartsWith('#')) {
        $parts = $line.Split('=', 2)
        $name = $parts[0].Trim()
        $val = $parts[1].Trim().Trim("'").Trim('"')
        [System.Environment]::SetEnvironmentVariable($name, $val, [System.EnvironmentVariableTarget]::Process)
    }
}

if ([string]::IsNullOrEmpty($env:ARGUS_SIGN_SECRET)) {
    Write-Error "ARGUS_SIGN_SECRET is empty in .env file!"
    exit 1
}

Write-Host "Checking Redis in Docker..." -ForegroundColor Cyan
if (Get-Command docker -ErrorAction SilentlyContinue) {
    $containerExists = docker ps -a --filter "name=argus-redis" --format "{{.Names}}"
    if ($containerExists -eq "argus-redis") {
        Write-Host "Container argus-redis found. Starting..."
        docker start argus-redis | Out-Null
    } else {
        Write-Host "Creating and running new Redis container..."
        docker run -d --name argus-redis -p 6379:6379 redis:7-alpine | Out-Null
    }
    Write-Host "Redis is up and running on port 6379!" -ForegroundColor Green
} else {
    Write-Error "Docker Desktop is not running or not installed! Please start Docker Desktop."
    exit 1
}

Write-Host "Installing project dependencies..." -ForegroundColor Cyan
& pnpm install
if ($LASTEXITCODE -ne 0) { exit 1 }

Write-Host "Initializing database & seeding data..." -ForegroundColor Cyan
Push-Location "$Root\packages\coordinator"
& pnpm exec prisma db push
& pnpm exec tsx src/seed.ts
Pop-Location

Write-Host "Launching services in separate windows..." -ForegroundColor Yellow

$CoordCmd = "Set-Location '$Root\packages\coordinator'; `$env:PORT='$CoordinatorPort'; `$env:REDIS_URL='redis://localhost:6379'; `$env:ARGUS_SIGN_SECRET='$env:ARGUS_SIGN_SECRET'; Write-Host 'Coordinator running on port :$CoordinatorPort'; pnpm exec tsx src/server.ts"
Start-Process powershell -ArgumentList "-NoExit", "-Command", $CoordCmd

Start-Sleep -Milliseconds 1500

for ($i = 1; $i -le $StorageNodes; $i++) {
    $port = $BaseStoragePort + $i - 1
    $dataDir = "$Root\packages\storage-node\data\node-$port"
    $StorageCmd = "Set-Location '$Root\packages\storage-node'; `$env:PORT='$port'; `$env:PUBLIC_HOST='localhost'; `$env:COORDINATOR_URL='http://localhost:$CoordinatorPort'; `$env:DATA_DIR='$dataDir'; Write-Host 'Storage Node $i running on port :$port'; pnpm exec tsx src/server.ts"
    Start-Process powershell -ArgumentList "-NoExit", "-Command", $StorageCmd
    Start-Sleep -Milliseconds 300
}

$EdgeCmd = "Set-Location '$Root\packages\edge-router'; `$env:PORT='$EdgePort'; `$env:COORDINATORS='localhost:$CoordinatorPort'; Write-Host 'Edge Router running on port :$EdgePort'; pnpm exec tsx src/server.ts"
Start-Process powershell -ArgumentList "-NoExit", "-Command", $EdgeCmd

Start-Sleep -Milliseconds 500

$FrontCmd = "Set-Location '$Root\packages\frontend'; Write-Host 'Frontend running on port :$FrontendPort'; pnpm exec vite --port $FrontendPort"
Start-Process powershell -ArgumentList "-NoExit", "-Command", $FrontCmd

Write-Host "All services successfully started!" -ForegroundColor Green