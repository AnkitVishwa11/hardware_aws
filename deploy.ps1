<#
.SYNOPSIS
    FanGuard & SubSentry AWS EC2 Docker Deployment Script for Windows PowerShell
.DESCRIPTION
    Packages the application, transfers it to the AWS EC2 instance via SCP,
    builds the production Docker containers, and executes health checks.
.EXAMPLE
    .\deploy.ps1 -Ec2Host "152.58.153.191" -PemKey "..\iot.pem"
#>

param(
    [Parameter(Mandatory=$false, Position=0)]
    [string]$Ec2Host = "3.110.44.14",

    [Parameter(Mandatory=$false, Position=1)]
    [string]$PemKey = "C:\Users\anubh\Videos\iot.pem",

    [Parameter(Mandatory=$false)]
    [string]$SshUser = "ubuntu"
)

$ErrorActionPreference = "Stop"

Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host "🚀 FanGuard & SubSentry AWS EC2 Deployment" -ForegroundColor Cyan
Write-Host "Target Host: $SshUser@$Ec2Host" -ForegroundColor White
Write-Host "SSH Key:     $PemKey" -ForegroundColor White
Write-Host "==========================================================" -ForegroundColor Cyan

# 1. Verify SSH Key
if (-not (Test-Path $PemKey)) {
    # Check Videos folder as fallback
    $altKey = "$env:USERPROFILE\Videos\*.pem"
    $found = Get-ChildItem -Path "$env:USERPROFILE\Videos" -Filter "*.pem" -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($found) {
        $PemKey = $found.FullName
        Write-Host "ℹ️ Using detected PEM key: $PemKey" -ForegroundColor Yellow
    } else {
        Write-Error "PEM key not found at '$PemKey'. Please provide the path to your AWS private key via -PemKey."
        exit 1
    }
}

# 2. Remote directory prep
Write-Host "`n--> [1/4] Preparing remote destination directory on EC2..." -ForegroundColor Green
ssh -i "$PemKey" -o StrictHostKeyChecking=no "$SshUser@$Ec2Host" "mkdir -p ~/hardware_aws"

# 3. Archive and Transfer
Write-Host "--> [2/4] Packaging repository files..." -ForegroundColor Green
$tempZip = "$env:TEMP\hardware_aws_deploy.zip"
if (Test-Path $tempZip) { Remove-Item $tempZip -Force }

# Use tar or git archive if available, or compress
tar --exclude="node_modules" --exclude=".git" --exclude="*.pem" --exclude="dist" --exclude="output" -czf "$env:TEMP\hardware_aws.tar.gz" .

Write-Host "--> Uploading archive via SCP to EC2..." -ForegroundColor Green
scp -i "$PemKey" -o StrictHostKeyChecking=no "$env:TEMP\hardware_aws.tar.gz" "$SshUser@${Ec2Host}:~/hardware_aws/"
Remove-Item "$env:TEMP\hardware_aws.tar.gz" -Force

Write-Host "--> Extracting files on EC2..." -ForegroundColor Green
ssh -i "$PemKey" -o StrictHostKeyChecking=no "$SshUser@$Ec2Host" "tar -xzf ~/hardware_aws/hardware_aws.tar.gz -C ~/hardware_aws/ && rm -f ~/hardware_aws/hardware_aws.tar.gz"

# 4. Launch Docker containers
Write-Host "--> [3/4] Launching Docker containers on EC2..." -ForegroundColor Green
$remoteCommands = @"
set -e
if ! command -v docker &> /dev/null; then
    echo 'Installing Docker Engine...'
    curl -fsSL https://get.docker.com -o get-docker.sh
    sudo sh get-docker.sh
    sudo usermod -aG docker \$USER
fi

sudo systemctl enable docker
sudo systemctl start docker

cd ~/hardware_aws
sudo docker compose down --remove-orphans || true
sudo docker compose up --build -d

echo 'Waiting for services to become healthy...'
sleep 8
sudo docker compose ps
"@

ssh -i "$PemKey" -o StrictHostKeyChecking=no "$SshUser@$Ec2Host" $remoteCommands

# 5. Health Checks
Write-Host "--> [4/4] Verifying health and API readiness..." -ForegroundColor Green
$healthCmd = @"
echo '=== Backend Health Check ==='
curl -s http://localhost:5000/health
echo ''
echo '=== FanGuard Telemetry Check ==='
curl -s http://localhost:5000/api/v1/devices/fanguard-001/latest
echo ''
"@
ssh -i "$PemKey" -o StrictHostKeyChecking=no "$SshUser@$Ec2Host" $healthCmd

Write-Host "`n==========================================================" -ForegroundColor Green
Write-Host "🎉 DEPLOYMENT COMPLETED SUCCESSFULLY!" -ForegroundColor Green
Write-Host "🌐 FanGuard Web Dashboard: http://$Ec2Host/" -ForegroundColor Cyan
Write-Host "🌀 FanGuard Ingestion API: http://$Ec2Host/api/v1/telemetry" -ForegroundColor Cyan
Write-Host "📡 SubSentry Telemetry API: http://$Ec2Host/api/sensor-data" -ForegroundColor White
Write-Host "==========================================================" -ForegroundColor Green

