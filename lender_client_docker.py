#!/usr/bin/env python3
"""
TaskForge Lender Client - Docker Version
This version runs training jobs inside a Docker container as requested.
"""

import requests
import time
import os
import subprocess
import sys
import zipfile
import shutil
from pathlib import Path

# Configuration - USER MUST UPDATE THIS
API_URL = "http://localhost:3000/api"
LENDER_ID = "lender-rog-4060" # Updated to your ROG Strix ID
LENDER_NAME = "My ROG Strix"
POLL_INTERVAL = 10
WORKSPACE_DIR = Path("./workspace_docker")
DOCKER_IMAGE = "pytorch/pytorch:latest" # Or any image with ML tools

# Create workspace directory
WORKSPACE_DIR.mkdir(exist_ok=True)

def log(message):
    """Print timestamped log message"""
    timestamp = time.strftime("%Y-%m-%d %H:%M:%S")
    print(f"[{timestamp}] {message}")

def get_available_jobs():
    """Fetch pending jobs for this lender"""
    try:
        # Fetch jobs assigned to me OR unassigned pending jobs
        # For now, just fetch all pending and filter client-side if needed, 
        # but API should support filtering.
        # We specifically want jobs assigned to US (lenderId=LENDER_ID)
        response = requests.get(f"{API_URL}/jobs?status=pending&lenderId={LENDER_ID}")
        response.raise_for_status()
        data = response.json()
        return data.get('jobs', [])
    except Exception as e:
        log(f"Error fetching jobs: {e}")
        return []

def accept_job(job_id, estimated_time="10 minutes"):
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

def run_training_docker(job_id, train_file_path):
    """Run training inside Docker"""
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
            log("ERROR: No train.py found in zip file")
            return None
            
        log(f"Running training in Docker ({DOCKER_IMAGE})...")
        
        # Docker command
        # Mount the job workspace to /app in container
        # Run python train.py
        cmd = [
            "docker", "run", "--rm",
            "--gpus", "all", # Enable GPU support
            "-v", f"{job_workspace.absolute()}:/app",
            "-w", "/app",
            DOCKER_IMAGE,
            "python", "train.py"
        ]
        
        log(f"Executing: {' '.join(cmd)}")
        
        result = subprocess.run(
            cmd,
            capture_output=True,
            text=True,
            timeout=1200 # 20 mins
        )
        
        log(f"Docker output:\n{result.stdout}")
        if result.stderr:
            log(f"Docker errors:\n{result.stderr}")
            
        if result.returncode == 0:
            log("Training completed successfully!")
            
            # Create output.zip from 'output' directory if it exists, else just zip the workspace results
            output_dir = job_workspace / "output"
            if not output_dir.exists():
                output_dir = job_workspace # Fallback
                
            shutil.make_archive(str(job_workspace / "output"), 'zip', output_dir)
            return job_workspace / "output.zip"
        else:
            log(f"Training failed with exit code {result.returncode}")
            return None

    except Exception as e:
        log(f"Error running Docker training: {e}")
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
    
    # Run training
    result_file = run_training_docker(job_id, train_file)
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
    log("=" * 60)
    log("TaskForge Lender Client (Docker Version) - Started")
    log(f"Lender ID: {LENDER_ID}")
    log("=" * 60)
    
    while True:
        try:
            jobs = get_available_jobs()
            if jobs:
                log(f"Found {len(jobs)} job(s)")
                process_job(jobs[0])
            else:
                print(".", end="", flush=True)
            time.sleep(POLL_INTERVAL)
        except KeyboardInterrupt:
            break
        except Exception as e:
            log(f"Error: {e}")
            time.sleep(POLL_INTERVAL)

if __name__ == "__main__":
    main()
