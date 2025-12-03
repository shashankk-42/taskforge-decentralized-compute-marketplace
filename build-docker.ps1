# Build and Setup Script for TaskForge Docker Integration

Write-Host "=" -NoNewline -ForegroundColor Cyan
Write-Host ("=" * 69) -ForegroundColor Cyan
Write-Host "TaskForge Docker Setup" -ForegroundColor Green
Write-Host ("=" * 70) -ForegroundColor Cyan
Write-Host ""

# Check if Docker is installed
Write-Host "Checking Docker installation..." -ForegroundColor Yellow
try {
    $dockerVersion = docker --version
    Write-Host "✓ Docker found: $dockerVersion" -ForegroundColor Green
} catch {
    Write-Host "✗ Docker not found!" -ForegroundColor Red
    Write-Host "Please install Docker Desktop from: https://www.docker.com/products/docker-desktop" -ForegroundColor Yellow
    exit 1
}

Write-Host ""
Write-Host "=" -NoNewline -ForegroundColor Cyan
Write-Host ("=" * 69) -ForegroundColor Cyan
Write-Host "Building Docker Image (this will take 10-20 minutes)" -ForegroundColor Yellow
Write-Host ("=" * 70) -ForegroundColor Cyan
Write-Host ""

Write-Host "This image includes:" -ForegroundColor Cyan
Write-Host "  • CUDA 12.2 + cuDNN 8" -ForegroundColor White
Write-Host "  • PyTorch with GPU support" -ForegroundColor White
Write-Host "  • TensorFlow with GPU support" -ForegroundColor White
Write-Host "  • OpenCV with CUDA acceleration" -ForegroundColor White
Write-Host "  • Jupyter Lab" -ForegroundColor White
Write-Host ""

$buildStart = Get-Date

# Build the Docker image
Write-Host "Starting build..." -ForegroundColor Yellow
docker build -t taskforge-gpu .

if ($LASTEXITCODE -eq 0) {
    $buildEnd = Get-Date
    $duration = $buildEnd - $buildStart
    
    Write-Host ""
    Write-Host "=" -NoNewline -ForegroundColor Green
    Write-Host ("=" * 69) -ForegroundColor Green
    Write-Host "✓ Docker image built successfully!" -ForegroundColor Green
    Write-Host "Build time: $($duration.ToString('mm\:ss'))" -ForegroundColor Cyan
    Write-Host ("=" * 70) -ForegroundColor Green
    Write-Host ""
    
    # Show image info
    Write-Host "Image details:" -ForegroundColor Cyan
    docker images taskforge-gpu
    
    Write-Host ""
    Write-Host "=" -NoNewline -ForegroundColor Cyan
    Write-Host ("=" * 69) -ForegroundColor Cyan
    Write-Host "Next Steps:" -ForegroundColor Yellow
    Write-Host ("=" * 70) -ForegroundColor Cyan
    Write-Host ""
    Write-Host "1. Make sure the backend server is running:" -ForegroundColor White
    Write-Host "   npm start" -ForegroundColor Cyan
    Write-Host ""
    Write-Host "2. Start the auto-processor:" -ForegroundColor White
    Write-Host "   python lender_auto_processor.py" -ForegroundColor Cyan
    Write-Host ""
    Write-Host "3. Accept jobs via the web dashboard" -ForegroundColor White
    Write-Host "   http://localhost:3000/lender.html" -ForegroundColor Cyan
    Write-Host ""
    Write-Host "4. Watch the auto-processor automatically:" -ForegroundColor White
    Write-Host "   • Download training files" -ForegroundColor Gray
    Write-Host "   • Run Docker containers" -ForegroundColor Gray
    Write-Host "   • Upload results" -ForegroundColor Gray
    Write-Host ""
    
} else {
    Write-Host ""
    Write-Host "=" -NoNewline -ForegroundColor Red
    Write-Host ("=" * 69) -ForegroundColor Red
    Write-Host "✗ Docker build failed!" -ForegroundColor Red
    Write-Host ("=" * 70) -ForegroundColor Red
    Write-Host ""
    Write-Host "Common issues:" -ForegroundColor Yellow
    Write-Host "  • Not enough disk space (need ~10GB)" -ForegroundColor White
    Write-Host "  • Docker daemon not running" -ForegroundColor White
    Write-Host "  • Network issues downloading packages" -ForegroundColor White
    Write-Host ""
    Write-Host "You can still use the system without Docker:" -ForegroundColor Cyan
    Write-Host "  python lender_client_simple.py" -ForegroundColor White
    Write-Host ""
    exit 1
}
