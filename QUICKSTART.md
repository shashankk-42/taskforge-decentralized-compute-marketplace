# Quick Start Guide - Automated Lender Client

## Prerequisites
1. Docker installed and running
2. Python 3 with requests library

## Step 1: Install Python Dependencies
```bash
pip install requests
```

## Step 2: Build Docker Image (Optional - for GPU training)
```bash
docker build -t taskforge-gpu .
```

**Note**: This will take 10-20 minutes as it installs CUDA, PyTorch, TensorFlow, etc.

For **quick testing without Docker**, you can modify `lender_client.py` to skip Docker and run Python directly.

## Step 3: Run the Automated Lender Client

### Option A: With Docker (Full GPU Support)
```bash
python lender_client.py
```

### Option B: Without Docker (Quick Test)
Edit `lender_client.py` and replace the `run_docker_container` function with a simple Python execution.

## What Happens Automatically:

```
[2025-12-01 23:10:00] TaskForge Lender Client started
[2025-12-01 23:10:00] Lender ID: lender_1733076600
[2025-12-01 23:10:00] Docker is available
[2025-12-01 23:10:00] --------------------------------------------------------
[2025-12-01 23:10:10] Found 1 available job(s)
[2025-12-01 23:10:10] Processing job 30e24b06-ff4f-406a-9679-8f5f2e1d521b: Test ML Training
[2025-12-01 23:10:11] Downloaded train.zip to workspace/30e24b06_train.zip
[2025-12-01 23:10:11] Updated job status to processing
[2025-12-01 23:10:11] Running Docker container for job 30e24b06...
[2025-12-01 23:10:11] Executing: docker run --rm --gpus all -v workspace/30e24b06:/workspace taskforge-gpu
[2025-12-01 23:10:25] Docker container completed successfully
[2025-12-01 23:10:26] Uploaded result for job 30e24b06
[2025-12-01 23:10:26] Job 30e24b06 completed successfully!
[2025-12-01 23:10:36] No jobs available, waiting...
```

## Testing Without Docker (Simplified Version)

If you want to test the automation **without building Docker**, here's a quick modification:

1. Open `lender_client.py`
2. Find the `run_docker_container` function (around line 90)
3. Replace it with this simplified version:

```python
def run_docker_container(job_id, train_file_path):
    """Run training without Docker (for testing)"""
    try:
        job_workspace = WORKSPACE_DIR / job_id
        job_workspace.mkdir(exist_ok=True)
        
        # Extract train.zip
        import zipfile
        with zipfile.ZipFile(train_file_path, 'r') as zip_ref:
            zip_ref.extractall(job_workspace)
        
        log(f"Running training script for job {job_id}...")
        
        # Run train.py directly
        result = subprocess.run(
            ["python", "train.py"],
            cwd=job_workspace,
            capture_output=True,
            text=True,
            timeout=600
        )
        
        if result.returncode == 0:
            log("Training completed successfully")
            
            # Create output.zip
            import shutil
            output_dir = job_workspace / "output"
            if output_dir.exists():
                shutil.make_archive(
                    str(job_workspace / "output"),
                    'zip',
                    output_dir
                )
                return job_workspace / "output.zip"
        
        return None
    except Exception as e:
        log(f"Error: {e}")
        return None
```

## Now Test It:

1. **Submit a new job** via borrower dashboard
2. **Run the lender client**:
   ```bash
   python lender_client.py
   ```
3. **Watch it work automatically**!
4. **Check borrower dashboard** - job will be completed with downloadable results

## Architecture Diagram:

```
┌─────────────┐         ┌──────────────┐         ┌─────────────┐
│  Borrower   │────────▶│   Express    │◀────────│   Lender    │
│  Dashboard  │ upload  │   Backend    │  poll   │   Client    │
└─────────────┘         └──────────────┘         └─────────────┘
                               │                         │
                               │                         ▼
                               │                  ┌─────────────┐
                               │                  │   Docker    │
                               │                  │ Container   │
                               │                  │  (GPU ML)   │
                               │                  └─────────────┘
                               │                         │
                               │◀────────────────────────┘
                               │      upload result
```

The **web dashboard** is for manual operation, the **Python client** is for automation!
