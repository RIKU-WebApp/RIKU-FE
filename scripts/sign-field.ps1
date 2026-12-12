# Android tester key is independent of production. Protect the password with Windows DPAPI.
[CmdletBinding()]
param([Parameter(Mandatory=$true)][string]$Destination)
$ErrorActionPreference='Stop'
$apk = Join-Path $PSScriptRoot '../android/app/build/outputs/apk/release/app-release-unsigned.apk'
if(!(Test-Path -LiteralPath $apk)){throw 'Build assembleRelease first.'}
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip=[IO.Compression.ZipFile]::OpenRead((Resolve-Path -LiteralPath $apk).Path)
try {
    $html=$zip.GetEntry('assets/public/index.html')
    $reader=[IO.StreamReader]::new($html.Open())
    try {
        if(!$reader.ReadToEnd().Contains('RIKU DEV | GPS 러닝 테스트')) {throw 'Only the independent field app can be signed.'}
    } finally { $reader.Dispose() }
    foreach($entry in $zip.Entries) {
        if ($entry.FullName -like 'assets/public/*.js') {
            $reader=[IO.StreamReader]::new($entry.Open())
            try {
                if ($reader.ReadToEnd() -match 'riku-server|/user/(login|profile)|accessToken|refreshToken|VITE_API_|http://localhost:18089') {throw 'Unexpected member dependency'}
            } finally { $reader.Dispose() }
        }
    }
} finally {$zip.Dispose()}
$folder=Join-Path $HOME '.android/riku-gps-dev'
$keystore=Join-Path $folder 'riku-dev.p12'
$sealed=Join-Path $folder 'riku-dev.dpapi'
try {
    if(!(Test-Path -LiteralPath $folder)){
        New-Item -ItemType Directory -Path $folder -ErrorAction Stop | Out-Null
        $random=[byte[]]::new(32)
        $rng=[Security.Cryptography.RandomNumberGenerator]::Create()
        try { $rng.GetBytes($random) } finally { $rng.Dispose() }
        $env:RIKU_DEV_SIGNING_TEMP=[Convert]::ToBase64String($random)
        ConvertTo-SecureString $env:RIKU_DEV_SIGNING_TEMP -AsPlainText -Force | ConvertFrom-SecureString | Set-Content -Encoding ASCII -LiteralPath $sealed
        & keytool.exe -genkeypair -alias riku-dev -storetype PKCS12 -keystore $keystore -storepass:env RIKU_DEV_SIGNING_TEMP -keyalg RSA -keysize 3072 -validity 3650 -dname 'CN=RIKU DEV GPS Testing'
        if($LASTEXITCODE -ne 0){throw 'Key generation failed'}
    }
    $secure=Get-Content -LiteralPath $sealed|ConvertTo-SecureString
    $env:RIKU_DEV_SIGNING_TEMP=[Net.NetworkCredential]::new('riku',$secure).Password
    & apksigner.bat sign --ks $keystore --ks-key-alias riku-dev --ks-pass env:RIKU_DEV_SIGNING_TEMP --out $Destination $apk
    if($LASTEXITCODE -ne 0){throw 'Signing failed'}
} finally { $env:RIKU_DEV_SIGNING_TEMP=$null }
& apksigner.bat verify --verbose --print-certs $Destination
if($LASTEXITCODE -ne 0){throw 'Verification failed'}
Get-FileHash -LiteralPath $Destination -Algorithm SHA256 | Select-Object -ExpandProperty Hash
