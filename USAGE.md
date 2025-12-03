# TaskForge - Complete Setup and Usage Guide

## 🚀 Quick Start (3 Steps)

### Step 1: Start the Backend Server
```powershell
npm start
```
Server runs on `http://localhost:3000`

### Step 2: Build Docker Image (One-time, 10-20 minutes)
```powershell
.\build-docker.ps1
```

### Step 3: Start Auto-Processor
```powershell
python lender_auto_processor.py
```

**That's it!** Now you can:
1. Go to `http://localhost:3000/lender.html`
2. Accept a job manually
3. Watch it process automatically! 🎉

---

## 📋 Complete Workflow

### For Borrowers (Need GPU Compute)

1. **Open**: http://localhost:3000/borrower.html
2. **Upload**: Your `train.zip` file (must contain `train.py`)
3. **Track**: Job status updates automatically
4. **Download**: Results when status shows "COMPLETED"

### For Lenders (Have GPU to Share)

#### Option 1: Semi-Automatic (Recommended)
**You control which jobs to accept, automation handles the rest**

1. **Start auto-processor**:
   ```powershell
   python lender_auto_processor.py
   ```

2. **Open dashboard**: http://localhost:3000/lender.html

3. **Accept jobs manually**: Click "Accept Job" on jobs you want

4. **Automation takes over**:
   - ✅ Downloads train.zip
   - ✅ Runs Docker container with GPU
   - ✅ Uploads results
   - ✅ Updates status

#### Option 2: Fully Automatic
**Accepts ALL pending jobs automatically**

```powershell
python lender_client.py
```

#### Option 3: Manual (No Automation)
**You handle everything via web dashboard**

1. Open: http://localhost:3000/lender.html
2. Accept job
3. Download train.zip
4. Process manually
5. Upload output.zip

---

## 🐳 Docker Integration

### What Docker Does

The Docker container provides:
- **CUDA 12.2** - GPU acceleration
- **PyTorch** - Deep learning framework
- **TensorFlow** - ML framework
- **OpenCV** - Computer vision with GPU
- **Isolated environment** - Safe execution

### Build Docker Image

```powershell
# Automated build with progress
.\build-docker.ps1

# Or manual build
docker build -t taskforge-gpu .
```

**Build time**: 10-20 minutes  
**Disk space needed**: ~10GB

### Test Docker Image

```powershell
# Test GPU access
docker run --gpus all taskforge-gpu nvidia-smi

# Run Jupyter Lab (for development)
docker run --gpus all -p 8888:8888 taskforge-gpu jupyter lab --ip=0.0.0.0 --allow-root --no-browser
```

---

## 📁 File Structure

```
taskforge/
├── server.js                      # Express backend
├── package.json                   # Node dependencies
├── Dockerfile                     # GPU-enabled container
├── entrypoint.sh                  # Docker automation script
├── build-docker.ps1               # Docker build helper
│
├── lender_auto_processor.py       # Semi-auto (accept manually, process auto)
├── lender_client.py               # Fully auto (accepts + processes)
├── lender_client_simple.py        # No Docker version
│
├── patent-temp-fronted/
│   ├── home.html                  # Landing page
│   ├── borrower.html              # Submit jobs
│   └── lender.html                # Accept jobs
│
├── uploads/                       # Training files
├── results/                       # Output files
├── workspace/                     # Processing workspace
└── jobs.json                      # Job database
```

---

## 🧪 Testing

### Test 1: Simple Job (No Docker)

1. **Create test file**:
   ```powershell
   # Already created: test_train.zip
   ```

2. **Submit via borrower dashboard**

3. **Run simple processor**:
   ```powershell
   python lender_client_simple.py
   ```

4. **Watch automatic processing** (no Docker needed)

### Test 2: With Docker

1. **Build Docker image** (if not done):
   ```powershell
   .\build-docker.ps1
   ```

2. **Start auto-processor**:
   ```powershell
   python lender_auto_processor.py
   ```

3. **Accept job via web dashboard**

4. **Watch Docker container run automatically**

---

## 🔧 Configuration

### Auto-Processor Settings

Edit `lender_auto_processor.py`:

```python
API_URL = "http://localhost:3000/api"  # Backend URL
POLL_INTERVAL = 5                       # Check every 5 seconds
DOCKER_IMAGE = "taskforge-gpu"          # Docker image name
WORKSPACE_DIR = Path("./workspace")     # Working directory
```

### Server Settings

Edit `server.js`:

```javascript
const PORT = process.env.PORT || 3000;  # Server port
```

---

## 🐛 Troubleshooting

### Docker Build Fails

**Issue**: Not enough disk space  
**Solution**: Free up ~10GB, or use `lender_client_simple.py`

**Issue**: Network timeout  
**Solution**: Retry build, check internet connection

### Auto-Processor Not Finding Jobs

**Issue**: Jobs not appearing  
**Solution**: 
- Check server is running (`npm start`)
- Verify jobs are in "accepted" status
- Check `processed_jobs.txt` - delete to reprocess

### GPU Not Detected

**Issue**: Docker can't access GPU  
**Solution**:
- Install NVIDIA Docker runtime
- Update GPU drivers
- Test: `docker run --gpus all nvidia/cuda:12.2.0-base-ubuntu22.04 nvidia-smi`

---

## 📊 System Architecture

```
┌─────────────┐         ┌──────────────┐         ┌─────────────────┐
│  Borrower   │────────▶│   Express    │◀────────│  Lender (Web)   │
│  Dashboard  │ upload  │   Backend    │  accept │   Dashboard     │
└─────────────┘         └──────────────┘         └─────────────────┘
                               │                          │
                               │                          │
                               ▼                          ▼
                        ┌──────────────┐         ┌─────────────────┐
                        │  jobs.json   │         │ Auto-Processor  │
                        │  (Database)  │         │   (Monitor)     │
                        └──────────────┘         └─────────────────┘
                                                          │
                                                          ▼
                                                  ┌─────────────────┐
                                                  │ Docker Container│
                                                  │   (GPU Train)   │
                                                  └─────────────────┘
                                                          │
                                                          ▼
                                                  ┌─────────────────┐
                                                  │  Upload Result  │
                                                  └─────────────────┘
```

---

## 🎯 Production Deployment

Before deploying to production:

1. **Add authentication** - Secure user accounts
2. **Add payment integration** - Monetize GPU sharing
3. **Use real database** - PostgreSQL/MongoDB instead of JSON
4. **Add rate limiting** - Prevent abuse
5. **Add monitoring** - Track system health
6. **Add logging** - Debug issues
7. **Use HTTPS** - Secure connections
8. **Add file validation** - Scan uploads for security

---

## 📝 License

MIT License - See LICENSE file

---

## 🤝 Support

For issues or questions:
1. Check this guide
2. Review `TESTING.md`
3. Check server logs
4. Review auto-processor output
