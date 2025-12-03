#!/usr/bin/env python3
"""
TaskForge Lender Client
This script runs on the lender's machine to:
1. Poll for available jobs
2. Download training files
3. Execute Docker container
4. Upload results
"""

import requests
import time
import os
import subprocess
import sys
from pathlib import Path

# Configuration
API_URL = "http://localhost:3000/api"
LENDER_NAME = "My GPU Lender"
LENDER_ID = f"lender_{int(time.time())}"
POLL_INTERVAL = 10  # seconds
DOCKER_IMAGE = "taskforge-gpu"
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

def accept_job(job_id, estimated_time="30 minutes"):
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

def run_docker_container(job_id, train_file_path):
    """Run Docker container to process the training job"""
    try:
        # Create job-specific workspace
        job_workspace = WORKSPACE_DIR / job_id
        job_workspace.mkdir(exist_ok=True)
        
        # Copy train.zip to job workspace
        import shutil
        shutil.copy(train_file_path, job_workspace / "train.zip")
        
        log(f"Running Docker container for job {job_id}...")
        
        # Docker run command
        cmd = [
            "docker", "run",
            "--rm",
            "--gpus", "all",
            "-v", f"{job_workspace.absolute()}:/workspace",
            DOCKER_IMAGE,
            "/bin/bash", "-c",
            "cd /workspace && "
            "unzip -q train.zip && "
            "python3 train.py && "
            "mkdir -p output && "
            "zip -r output.zip output/"
        ]
        
        log(f"Executing: {' '.join(cmd)}")
        
        # Run Docker container
        result = subprocess.run(
            cmd,
            capture_output=True,
            text=True,
            timeout=3600  # 1 hour timeout
        )
        
        if result.returncode == 0:
            log(f"Docker container completed successfully")
            output_file = job_workspace / "output.zip"
            if output_file.exists():
                return output_file
            else:
                log("Warning: output.zip not found")
                return None
        else:
            log(f"Docker container failed with error:\n{result.stderr}")
            return None
            
    except subprocess.TimeoutExpired:
        log("Docker container timed out (1 hour limit)")
        return None
    except Exception as e:
        log(f"Error running Docker container: {e}")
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
    
    # Run Docker container
    result_file = run_docker_container(job_id, train_file)
    if not result_file:
        log(f"Failed to process job {job_id}")
        update_job_status(job_id, "failed")
        return False
    
    # Upload result
    if upload_result(job_id, result_file):
        log(f"Job {job_id} completed successfully!")
        return True
    else:
        log(f"Failed to upload result for job {job_id}")
        update_job_status(job_id, "failed")
        return False

def main():
    """Main loop"""
    log("TaskForge Lender Client started")
    log(f"Lender ID: {LENDER_ID}")
    log(f"Lender Name: {LENDER_NAME}")
    log(f"API URL: {API_URL}")
    log(f"Docker Image: {DOCKER_IMAGE}")
    log(f"Workspace: {WORKSPACE_DIR.absolute()}")
    log(f"Polling interval: {POLL_INTERVAL} seconds")
    log("-" * 60)
    
    # Check Docker availability
    try:
        subprocess.run(["docker", "--version"], capture_output=True, check=True)
        log("Docker is available")
    except Exception as e:
        log(f"ERROR: Docker is not available: {e}")
        log("Please install Docker and ensure it's running")
        sys.exit(1)
    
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
            log("Shutting down...")
            break
        except Exception as e:
            log(f"Unexpected error: {e}")
            time.sleep(POLL_INTERVAL)

if __name__ == "__main__":
    main()
