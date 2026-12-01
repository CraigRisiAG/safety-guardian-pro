param(
    [Parameter(Mandatory = $true)]
    [ValidateSet('migrate', 'seed', 'reset', 'reseed', 'all')]
    [string]$Action,

    [string]$DatabaseUrl = $env:DATABASE_URL,
    [string]$PsqlPath = 'psql'
)

$ErrorActionPreference = 'Stop'

$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$schemaFiles = @(
    (Join-Path $scriptDir '001_initial_safety_guardian_schema.sql'),
    (Join-Path $scriptDir '004_auth_credentials.sql')
)

$seedFiles = @(
    (Join-Path $scriptDir '002_seed_test_data.sql'),
    (Join-Path $scriptDir '005_seed_auth_credentials.sql')
)

$resetFile = Join-Path $scriptDir '003_seed_reset.sql'

function Invoke-SqlFile {
    param(
        [Parameter(Mandatory = $true)]
        [string]$FilePath
    )

    if (-not (Test-Path $FilePath)) {
        throw "SQL file not found: $FilePath"
    }

    Write-Host "Running $([System.IO.Path]::GetFileName($FilePath))..."

    $args = @('-v', 'ON_ERROR_STOP=1', '-f', $FilePath)
    if (-not [string]::IsNullOrWhiteSpace($DatabaseUrl)) {
        $args = @('-d', $DatabaseUrl) + $args
    }

    & $PsqlPath @args

    if ($LASTEXITCODE -ne 0) {
        throw "psql failed for file: $FilePath"
    }
}

try {
    switch ($Action) {
        'migrate' {
            foreach ($file in $schemaFiles) {
                Invoke-SqlFile -FilePath $file
            }
        }
        'seed' {
            foreach ($file in $seedFiles) {
                Invoke-SqlFile -FilePath $file
            }
        }
        'reset' {
            Invoke-SqlFile -FilePath $resetFile
        }
        'reseed' {
            Invoke-SqlFile -FilePath $resetFile
            foreach ($file in $seedFiles) {
                Invoke-SqlFile -FilePath $file
            }
        }
        'all' {
            foreach ($file in $schemaFiles) {
                Invoke-SqlFile -FilePath $file
            }

            foreach ($file in $seedFiles) {
                Invoke-SqlFile -FilePath $file
            }
        }
    }

    Write-Host "Completed action: $Action" -ForegroundColor Green
}
catch {
    Write-Error $_
    exit 1
}
