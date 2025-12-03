#!/usr/bin/env python3
"""
TaskForge Lender Client - Simplified Version (No Docker Required)
This version runs train.py directly without Docker for quick testing
"""

import requests
import time
import os
import subprocess
import sys
import zipfile
import shutil
from pathlib import Path

# Configuration
API_URL = "http://localhost:3000/api"
LENDER_NAME = "Auto Lender (No Docker)"
LENDER_ID = f"lender_{int(time.time())}"
POLL_INTERVAL = 10  # seconds
WORKSPACE_DIR = Path("./workspace")

# Create workspace directory
WORKSPACE_DIR.mkdir(exist_ok=True)

def log(message):
    """Print timestamped log message"""
    timestamp = time.strftime("%Y-%m-%d %H:%M:%S")
    print(f"[{timestamp}] {message}")

def get_available_jobs():
    """Fetch pending jobs from the server"""
    try:
        response = requests.get(f"{API_URL}/jobs?status=pending")
        response.raise_for_status()
        data = response.json()
        return data.get('jobs', [])
    except Exception as e:
        log(f"Error fetching jobs: {e}")
        return []

def accept_job(job_id, estimated_time="5 minutes"):
    """Accept a job"""
    try:
        response = requests.post(
            f"{API_URL}/jobs/{job_id}/accept",
            json={
                "lenderId": LENDER_ID,
                "lenderName": LENDER_NAME,
                "estimatedTime": estimated_time
            }
        )
        response.raise_for_status()
        return response.json()
    except Exception as e:
        log(f"Error accepting job: {e}")
        return None

def download_train_file(job_id):
    """Download the train.zip file for a job"""
    try:
        response = requests.get(f"{API_URL}/jobs/{job_id}/download")
        response.raise_for_status()
        
        # Save to workspace
        file_path = WORKSPACE_DIR / f"{job_id}_train.zip"
        with open(file_path, 'wb') as f:
            f.write(response.content)
        
        log(f"Downloaded train.zip to {file_path}")
        return file_path
    except Exception as e:
        log(f"Error downloading train file: {e}")
        return None

def update_job_status(job_id, status):
    """Update job status"""
    try:
        response = requests.patch(
            f"{API_URL}/jobs/{job_id}/status",
            json={"status": status}
        )
        response.raise_for_status()
        log(f"Updated job {job_id} status to {status}")
        return True
    except Exception as e:
        log(f"Error updating job status: {e}")
        return False

def run_training_directly(job_id, train_file_path):
    """Run training directly without Docker"""
    try:
        # Create job-specific workspace
        job_workspace = WORKSPACE_DIR / job_id
        job_workspace.mkdir(exist_ok=True)
        
        log(f"Extracting train.zip for job {job_id}...")
        
        # Extract train.zip
        with zipfile.ZipFile(train_file_path, 'r') as zip_ref:
            zip_ref.extractall(job_workspace)
        
        # Check if train.py exists
        train_script = job_workspace / "train.py"
        if not train_script.exists():
            # Try example_train.py
            train_script = job_workspace / "example_train.py"
            if not train_script.exists():
                log("ERROR: No train.py or example_train.py found in zip file")
                return None
        
        log(f"Running {train_script.name}...")
        
        # Run train.py directly
        result = subprocess.run(
            [sys.executable, train_script.name],
            cwd=job_workspace,
            capture_output=True,
            text=True,
            timeout=600  # 10 minute timeout
        )
        
        log(f"Training output:\n{result.stdout}")
        
        if result.stderr:
            log(f"Training errors:\n{result.stderr}")
        
        if result.returncode == 0:
            log("Training completed successfully!")
            
            # Create output.zip
            output_dir = job_workspace / "output"
            if output_dir.exists() and any(output_dir.iterdir()):
                log("Creating output.zip...")
                output_zip = job_workspace / "output"
                shutil.make_archive(str(output_zip), 'zip', output_dir)
                output_file = job_workspace / "output.zip"
                
                if output_file.exists():
                    log(f"Created output.zip ({output_file.stat().st_size} bytes)")
                    return output_file
                else:
                    log("ERROR: Failed to create output.zip")
                    return None
            else:
                log("WARNING: No output directory found or it's empty")
                # Create a dummy output
                output_dir.mkdir(exist_ok=True)
                (output_dir / "no_output.txt").write_text("Training completed but no output was generated")
                shutil.make_archive(str(job_workspace / "output"), 'zip', output_dir)
                return job_workspace / "output.zip"
        else:
            log(f"Training failed with exit code {result.returncode}")
            return None
            
    except subprocess.TimeoutExpired:
        log("Training timed out (10 minute limit)")
        return None
    except Exception as e:
        log(f"Error running training: {e}")
        import traceback
        log(traceback.format_exc())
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
        
        log(f"Uploaded result for job {job_id}")
        return True
    except Exception as e:
        log(f"Error uploading result: {e}")
        return False

def process_job(job):
    """Process a single job end-to-end"""
    job_id = job['id']
    log(f"Processing job {job_id}: {job['description']}")
    
    # Accept the job
    if not accept_job(job_id):
        log(f"Failed to accept job {job_id}")
        return False
    
    # Download train file
    train_file = download_train_file(job_id)
    if not train_file:
        log(f"Failed to download train file for job {job_id}")
        update_job_status(job_id, "failed")
        return False
    
    # Update status to processing
    update_job_status(job_id, "processing")
    
    # Run training directly (no Docker)
    result_file = run_training_directly(job_id, train_file)
    if not result_file:
        log(f"Failed to process job {job_id}")
        update_job_status(job_id, "failed")
        return False
    
    # Upload result
    if upload_result(job_id, result_file):
        log(f"✓ Job {job_id} completed successfully!")
        return True
    else:
        log(f"Failed to upload result for job {job_id}")
        update_job_status(job_id, "failed")
        return False

def main():
    """Main loop"""
    log("=" * 60)
    log("TaskForge Lender Client (No Docker) - Started")
    log("=" * 60)
    log(f"Lender ID: {LENDER_ID}")
    log(f"Lender Name: {LENDER_NAME}")
    log(f"API URL: {API_URL}")
    log(f"Workspace: {WORKSPACE_DIR.absolute()}")
    log(f"Polling interval: {POLL_INTERVAL} seconds")
    log("=" * 60)
    log("NOTE: This version runs Python directly (no Docker)")
    log("=" * 60)
    
    # Main loop
    while True:
        try:
            # Get available jobs
            jobs = get_available_jobs()
            
            if jobs:
                log(f"Found {len(jobs)} available job(s)")
                # Process the first available job
                process_job(jobs[0])
            else:
                log("No jobs available, waiting...")
            
            # Wait before next poll
            time.sleep(POLL_INTERVAL)
            
        except KeyboardInterrupt:
            log("=" * 60)
            log("Shutting down...")
            log("=" * 60)
            break
        except Exception as e:
            log(f"Unexpected error: {e}")
            import traceback
            log(traceback.format_exc())
            time.sleep(POLL_INTERVAL)

if __name__ == "__main__":
    main()
