#!/usr/bin/env python3
"""
TaskForge Auto-Processor
Monitors jobs that YOU accept via the web dashboard and automatically processes them with Docker
"""

import requests
import time
import os
import subprocess
import sys
from pathlib import Path

# Configuration
# Point this to your deployed Render service.
# Example: https://taskforge.onrender.com/api
API_URL = os.getenv("TASKFORGE_API_URL", "http://localhost:3000/api")
POLL_INTERVAL = int(os.getenv("TASKFORGE_POLL_INTERVAL", "5"))  # seconds
DOCKER_IMAGE = os.getenv("TASKFORGE_DOCKER_IMAGE", "taskforge-gpu")
WORKSPACE_DIR = Path(os.getenv("TASKFORGE_WORKSPACE_DIR", "./workspace"))
PROCESSED_JOBS_FILE = Path(os.getenv("TASKFORGE_PROCESSED_JOBS_FILE", "./processed_jobs.txt"))

# Create workspace directory
WORKSPACE_DIR.mkdir(exist_ok=True)

# Track which jobs we've already processed
def load_processed_jobs():
    if PROCESSED_JOBS_FILE.exists():
        return set(PROCESSED_JOBS_FILE.read_text().strip().split('\n'))
    return set()

def mark_job_processed(job_id):
    with open(PROCESSED_JOBS_FILE, 'a') as f:
        f.write(f"{job_id}\n")

def log(message):
    """Print timestamped log message"""
    timestamp = time.strftime("%Y-%m-%d %H:%M:%S")
    print(f"[{timestamp}] {message}")

def get_accepted_jobs():
    """Fetch jobs that are in 'accepted' status"""
    try:
        response = requests.get(f"{API_URL}/jobs?status=accepted")
        response.raise_for_status()
        data = response.json()
        return data.get('jobs', [])
    except Exception as e:
        log(f"Error fetching jobs: {e}")
        return []

def download_train_file(job_id):
    """Download the train.zip file for a job"""
    try:
        response = requests.get(f"{API_URL}/jobs/{job_id}/download")
        response.raise_for_status()
        
        file_path = WORKSPACE_DIR / f"{job_id}_train.zip"
        with open(file_path, 'wb') as f:
            f.write(response.content)
        
        log(f"✓ Downloaded train.zip ({len(response.content)} bytes)")
        return file_path
    except Exception as e:
        log(f"✗ Error downloading train file: {e}")
        return None

def update_job_status(job_id, status):
    """Update job status"""
    try:
        response = requests.patch(
            f"{API_URL}/jobs/{job_id}/status",
            json={"status": status}
        )
        response.raise_for_status()
        log(f"✓ Updated job status to '{status}'")
        return True
    except Exception as e:
        log(f"✗ Error updating job status: {e}")
        return False

def run_docker_container(job_id, train_file_path):
    """Run Docker container to process the training job.

    If the container fails after training but before creating output.zip
    (e.g. because the 'zip' CLI is missing), we will look for an 'output'
    directory in the job workspace and create output.zip on the host.
    """
    try:
        # Create job-specific workspace
        job_workspace = WORKSPACE_DIR / job_id
        job_workspace.mkdir(exist_ok=True)
        
        # Copy train.zip to job workspace
        import shutil
        shutil.copy(train_file_path, job_workspace / "train.zip")
        
        log(f"🐳 Starting Docker container...")
        
        # Docker run command
        cmd = [
            "docker", "run",
            "--rm",
            "--gpus", "all",
            "-v", f"{job_workspace.absolute()}:/workspace",
            DOCKER_IMAGE
        ]
        
        log(f"Executing: {' '.join(cmd)}")
        
        # Run Docker container
        result = subprocess.run(
            cmd,
            capture_output=True,
            text=True,
            timeout=3600  # 1 hour timeout
        )
        
        if result.stdout:
            log(f"Docker output:\n{result.stdout}")
        
        # Path where we expect the container (or host) to write the archive
        output_file = job_workspace / "output.zip"

        # If container reported success, trust it but still verify the file
        if result.returncode == 0:
            log(f"✓ Docker container completed successfully")
            if output_file.exists():
                log(f"✓ Found output.zip ({output_file.stat().st_size} bytes)")
                return output_file
            else:
                log("✗ Warning: output.zip not found even though container succeeded")
                # fall through to host-side recovery checks below

        else:
            # Container failed – log stderr
            log(f"✗ Docker container failed with error:\n{result.stderr}")

        # =========================
        # Host-side recovery logic
        # =========================

        # 1) If the training script saved a model (e.g. *.pth), archive it even
        #    if the container couldn't run 'zip'.
        try:
            model_path = None
            for path in job_workspace.rglob("*.pth"):
                if path.is_file():
                    model_path = path
                    break

            if model_path is not None:
                log(f"⚠️  Detected trained model at {model_path}; creating output.zip on host...")
                import zipfile
                with zipfile.ZipFile(output_file, "w", zipfile.ZIP_DEFLATED) as zf:
                    # Store the model under 'output/' inside the zip
                    arcname = f"output/{model_path.name}"
                    zf.write(model_path, arcname)
                log(f"✓ Created output.zip on host from model file ({output_file.stat().st_size} bytes)")
                return output_file
        except Exception as model_zip_err:
            log(f"✗ Failed to create model-based output.zip on host: {model_zip_err}")

        # 2) If an 'output' directory exists with any files, zip that directory.
        try:
            output_dir = job_workspace / "output"
            if output_dir.exists() and any(output_dir.rglob("*")):
                log("⚠️  Detected output directory; zipping it on host...")
                import zipfile
                with zipfile.ZipFile(output_file, "w", zipfile.ZIP_DEFLATED) as zf:
                    for path in output_dir.rglob("*"):
                        if path.is_file():
                            zf.write(path, path.relative_to(job_workspace))
                log(f"✓ Created output.zip on host from output directory ({output_file.stat().st_size} bytes)")
                return output_file
        except Exception as dir_zip_err:
            log(f"✗ Failed to create directory-based output.zip on host: {dir_zip_err}")

        # No usable output found
        log("✗ No trained model or output directory found; cannot create output.zip")
        return None
            
    except subprocess.TimeoutExpired:
        log("✗ Docker container timed out (1 hour limit)")
        return None
    except FileNotFoundError:
        log("✗ Docker not found. Please install Docker or use lender_client_simple.py")
        return None
    except Exception as e:
        log(f"✗ Error running Docker container: {e}")
        return None

def upload_result(job_id, result_file_path):
    """Upload the result file"""
    try:
        with open(result_file_path, 'rb') as f:
            files = {'resultFile': f}
            response = requests.post(
                f"{API_URL}/jobs/{job_id}/result",
                files=files
            )
            response.raise_for_status()
        
        log(f"✓ Uploaded result successfully")
        return True
    except Exception as e:
        log(f"✗ Error uploading result: {e}")
        return False

def process_job(job):
    """Process a single job end-to-end"""
    job_id = job['id']
    
    log("=" * 60)
    log(f"🚀 AUTO-PROCESSING JOB")
    log(f"Job ID: {job_id}")
    log(f"Description: {job['description']}")
    log(f"Borrower: {job['borrowerName']}")
    log(f"Accepted by: {job.get('lenderName', 'Unknown')}")
    log("=" * 60)
    
    # Download train file
    train_file = download_train_file(job_id)
    if not train_file:
        log(f"✗ Failed to download train file")
        update_job_status(job_id, "failed")
        return False
    
    # Update status to processing
    update_job_status(job_id, "processing")
    
    # Run Docker container
    result_file = run_docker_container(job_id, train_file)
    if not result_file:
        log(f"✗ Failed to process job")
        update_job_status(job_id, "failed")
        return False
    
    # Upload result
    if upload_result(job_id, result_file):
        log(f"✅ JOB COMPLETED SUCCESSFULLY!")
        log("=" * 60)
        return True
    else:
        log(f"✗ Failed to upload result")
        update_job_status(job_id, "failed")
        return False

def main():
    """Main monitoring loop"""
    log("=" * 70)
    log("🤖 TaskForge Auto-Processor Started")
    log("=" * 70)
    log("This service monitors jobs YOU accept via the web dashboard")
    log("and automatically processes them with Docker")
    log("")
    log(f"API URL: {API_URL}")
    log(f"Docker Image: {DOCKER_IMAGE}")
    log(f"Workspace: {WORKSPACE_DIR.absolute()}")
    log(f"Poll Interval: {POLL_INTERVAL} seconds")
    log("=" * 70)
    log("")
    log("💡 How to use:")
    log("1. Go to the lender dashboard in your browser")
    log("2. Accept a job manually")
    log("3. This script will automatically:")
    log("   - Download the training file")
    log("   - Run it in Docker with GPU support")
    log("   - Upload the results")
    log("")
    log("=" * 70)
    
    # Check Docker availability
    try:
        result = subprocess.run(
            ["docker", "--version"], 
            capture_output=True, 
            check=True,
            text=True
        )
        log(f"✓ Docker found: {result.stdout.strip()}")
    except Exception as e:
        log(f"⚠️  WARNING: Docker not available: {e}")
        log(f"⚠️  You can still use this, but it will fail when trying to run containers")
        log(f"⚠️  Alternative: Use lender_client_simple.py (no Docker required)")
    
    log("")
    log("🔍 Monitoring for accepted jobs...")
    log("")
    
    processed_jobs = load_processed_jobs()
    
    # Main loop
    while True:
        try:
            # Get accepted jobs
            jobs = get_accepted_jobs()
            
            # Filter out jobs we've already processed
            new_jobs = [job for job in jobs if job['id'] not in processed_jobs]
            
            if new_jobs:
                for job in new_jobs:
                    log(f"📥 New accepted job detected: {job['id']}")
                    success = process_job(job)
                    
                    # Mark as processed regardless of success/failure
                    # (so we don't retry failed jobs infinitely)
                    mark_job_processed(job['id'])
                    processed_jobs.add(job['id'])
                    
                    if success:
                        log("✅ Ready for next job!")
                    else:
                        log("⚠️  Job failed, but marked as processed")
                    log("")
            
            # Wait before next poll
            time.sleep(POLL_INTERVAL)
            
        except KeyboardInterrupt:
            log("")
            log("=" * 70)
            log("👋 Shutting down Auto-Processor...")
            log("=" * 70)
            break
        except Exception as e:
            log(f"⚠️  Unexpected error: {e}")
            import traceback
            log(traceback.format_exc())
            time.sleep(POLL_INTERVAL)

if __name__ == "__main__":
    main()
