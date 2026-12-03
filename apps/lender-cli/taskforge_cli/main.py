from __future__ import annotations

import json
import os
import platform
import re
import subprocess
import tempfile
import threading
import time
import zipfile
from pathlib import Path
from typing import Optional

import psutil
import requests
import typer
from rich import print

app = typer.Typer(help="TaskForge lender CLI")
CONFIG_DIR = Path.home() / ".taskforge"
CONFIG_FILE = Path(os.getenv("TASKFORGE_CREDENTIALS_FILE", CONFIG_DIR / "credentials.json")).expanduser()
API_URL = os.getenv("TASKFORGE_API_URL", "http://localhost:4000/api/v1").rstrip("/")
JOB_IMAGE = os.getenv("TASKFORGE_JOB_IMAGE") or "taskforge-gpu:local"


def save_credentials(data: dict) -> None:
    CONFIG_DIR.mkdir(parents=True, exist_ok=True)
    CONFIG_FILE.write_text(json.dumps(data, indent=2), encoding="utf-8")


def load_credentials() -> dict:
    if not CONFIG_FILE.exists():
        raise typer.BadParameter("Run `taskforge register` first.")
    return json.loads(CONFIG_FILE.read_text(encoding="utf-8"))


def api_request(
    method: str,
    endpoint: str,
    *,
    credentials: Optional[dict] = None,
    timeout: int = 20,
    **kwargs,
) -> requests.Response:
    config = credentials or {}
    headers = kwargs.pop("headers", {})
    headers["X-TaskForge-Client"] = "lender-cli"
    if config.get("apiKey"):
        headers["Authorization"] = f"ApiKey {config['apiKey']}"
    response = requests.request(
        method,
        f"{config.get('apiUrl', API_URL)}{endpoint}",
        headers=headers,
        timeout=timeout,
        **kwargs,
    )
    response.raise_for_status()
    return response


def detect_gpu() -> tuple[str, int, str]:
    result = subprocess.run(
        ["nvidia-smi", "--query-gpu=name,memory.total", "--format=csv,noheader"],
        check=True,
        capture_output=True,
        text=True,
        timeout=10,
    )
    first_gpu = result.stdout.strip().splitlines()[0]
    name, memory = [part.strip() for part in first_gpu.split(",", maxsplit=1)]
    memory_mib = int(re.search(r"\d+", memory).group())
    return name, max(1, round(memory_mib / 1024)), os.getenv("CUDA_VERSION", "unknown")


def register_lender(email: str, password: str, price_per_minute: float, api_url: str) -> dict:
    gpu_model, vram_gb, cuda_version = detect_gpu()
    headers = {"Content-Type": "application/json", "X-TaskForge-Client": "lender-cli"}
    session = requests.Session()
    user_response = session.post(
        f"{api_url}/auth/register",
        headers=headers,
        json={"email": email, "password": password, "role": "LENDER"},
        timeout=20,
    )
    if user_response.status_code == 409:
        user_response = session.post(
            f"{api_url}/auth/login",
            headers=headers,
            json={"email": email, "password": password},
            timeout=20,
        )
    user_response.raise_for_status()
    specs = {
        "gpuModel": gpu_model,
        "vramGb": vram_gb,
        "ramGb": max(1, round(psutil.virtual_memory().total / (1024**3))),
        "cpuModel": platform.processor() or platform.machine(),
        "os": platform.platform(),
        "cudaVersion": cuda_version,
        "pricePerMinute": price_per_minute,
    }
    response = session.post(
        f"{api_url}/lenders/register",
        headers=headers,
        json=specs,
        timeout=20,
    )
    response.raise_for_status()
    result = response.json()
    return {
        "apiUrl": api_url,
        "apiKey": result["apiKey"],
        "lenderId": result["lender"]["id"],
        "profile": specs,
    }


def heartbeat(credentials: dict) -> None:
    api_request("POST", "/lenders/heartbeat", credentials=credentials)


def safe_extract_and_validate(archive: Path, maximum_bytes: int = 2 * 1024**3) -> None:
    with zipfile.ZipFile(archive) as zipped:
        entries = zipped.infolist()
        if len(entries) > 10_000 or sum(item.file_size for item in entries) > maximum_bytes:
            raise ValueError("Training ZIP exceeds extraction limits")
        for item in entries:
            target = (archive.parent / item.filename).resolve()
            if archive.parent.resolve() not in target.parents and target != archive.parent.resolve():
                raise ValueError("Training ZIP contains an unsafe path")
            if item.external_attr >> 16 & 0o170000 == 0o120000:
                raise ValueError("Training ZIP contains a symbolic link")


def run_job(job: dict, credentials: dict) -> None:
    headers = {"Authorization": f"ApiKey {credentials['apiKey']}"}
    job_id = job["id"]
    try:
        api_request("POST", f"/jobs/{job_id}/accept", credentials=credentials)
        with tempfile.TemporaryDirectory(prefix="taskforge-job-") as temp_dir:
            temp_root = Path(temp_dir)
            input_dir = temp_root / "input"
            result_dir = temp_root / "results"
            input_dir.mkdir()
            result_dir.mkdir()
            archive = input_dir / "train.zip"
            download_response = api_request(
                "GET",
                f"/jobs/{job_id}/download",
                credentials=credentials,
                timeout=20,
            )
            download = requests.get(download_response.json()["downloadUrl"], timeout=300, stream=True)
            download.raise_for_status()
            with archive.open("wb") as target:
                for chunk in download.iter_content(chunk_size=1024 * 1024):
                    if chunk:
                        target.write(chunk)
            safe_extract_and_validate(archive)

            if not JOB_IMAGE:
                raise RuntimeError(
                    "TASKFORGE_JOB_IMAGE is not set; configure a reviewed GPU runner image before execution"
                )
            output_zip = result_dir / "output.zip"
            container_name = f"taskforge-job-{job_id}"
            command = [
                "docker",
                "run",
                "--rm",
                "--name",
                container_name,
                "--gpus",
                "all",
                "--network",
                "none",
                "--cpus",
                "4",
                "--memory",
                "8g",
                "--pids-limit",
                "256",
                "--cap-drop",
                "ALL",
                "--security-opt",
                "no-new-privileges",
                "--read-only",
                "--tmpfs",
                "/tmp:rw,noexec,nosuid,size=1g,uid=65534,gid=65534",
                "--tmpfs",
                "/workspace:rw,exec,nosuid,size=3g,uid=65534,gid=65534",
                "--user",
                "65534:65534",
                "--workdir",
                "/workspace",
                "--volume",
                f"{input_dir}:/input:ro",
                "--volume",
                f"{result_dir}:/results:rw",
                "--entrypoint",
                "python3",
                JOB_IMAGE,
                "/usr/local/bin/taskforge-run",
            ]
            timeout = min(max(int(job["estimatedMinutes"]) * 60 + 300, 300), 45_000)
            print(f"[cyan]Starting Docker container {container_name} for job {job_id}.[/cyan]")
            result = subprocess.run(
                command,
                check=True,
                capture_output=True,
                text=True,
                timeout=timeout,
            )
            print(result.stdout[-2000:])
            if not output_zip.is_file():
                raise RuntimeError("The GPU runner completed without producing output.zip")
            upload_response = api_request(
                "POST", f"/jobs/{job_id}/result/upload-url", credentials=credentials
            )
            with output_zip.open("rb") as result_file:
                upload_response = requests.put(
                    upload_response.json()["uploadUrl"],
                    data=result_file,
                    headers={"Content-Type": "application/zip"},
                    timeout=300,
                )
                upload_response.raise_for_status()
            api_request("POST", f"/jobs/{job_id}/result/complete", credentials=credentials)
        print(f"[green]Job {job_id} completed and results uploaded.[/green]")
    except (requests.RequestException, subprocess.SubprocessError, OSError, ValueError, RuntimeError) as exc:
        reason = str(exc)
        if isinstance(exc, subprocess.CalledProcessError):
            output = "\n".join(part for part in (exc.stdout, exc.stderr) if part).strip()
            reason = f"Docker runner exited with status {exc.returncode}"
            if output:
                reason = f"{reason}: {output}"
            print(f"[red]Docker runner output:[/red]\n{output[-3000:]}")
        reason = reason[:1900]
        print(f"[red]Job {job_id} failed:[/red] {reason}")
        try:
            api_request(
                "PUT",
                f"/jobs/{job_id}/status",
                credentials=credentials,
                json={"errorReason": reason},
            )
        except requests.RequestException as status_error:
            print(f"[red]Could not report failed job {job_id}:[/red] {status_error}")


@app.command()
def register(
    email: str = typer.Option(..., prompt=True),
    password: str = typer.Option(..., prompt=True, hide_input=True, confirmation_prompt=True),
    price_per_minute: float = typer.Option(1.0, min=0.01, max=10000),
    api_url: str = typer.Option(API_URL, help="TaskForge API base URL, ending in /api/v1"),
) -> None:
    normalized_api_url = api_url.rstrip("/")
    try:
        credentials = register_lender(email, password, price_per_minute, normalized_api_url)
    except (requests.RequestException, subprocess.SubprocessError, OSError, ValueError, IndexError) as exc:
        raise typer.BadParameter(f"Lender registration failed: {exc}") from exc
    save_credentials(credentials)
    print(f"[green]Registered {credentials['profile']['gpuModel']} as lender {credentials['lenderId']}.[/green]")
    print("[yellow]Start the agent after setting TASKFORGE_JOB_IMAGE to a tested GPU runner image.[/yellow]")


@app.command()
def doctor() -> None:
    checks = {
        "docker": ["docker", "--version"],
        "nvidia_smi": ["nvidia-smi", "--query-gpu=name,memory.total", "--format=csv,noheader"],
    }
    for name, command in checks.items():
        try:
            result = subprocess.run(command, check=True, capture_output=True, text=True, timeout=10)
            print(f"[green]{name} OK[/green]: {result.stdout.strip()[:120]}")
        except (FileNotFoundError, subprocess.CalledProcessError, subprocess.TimeoutExpired) as exc:
            print(f"[red]{name} FAILED[/red]: {exc}")
    if JOB_IMAGE:
        try:
            subprocess.run(["docker", "image", "inspect", JOB_IMAGE], check=True, capture_output=True, timeout=10)
            print(f"[green]job image OK[/green]: {JOB_IMAGE}")
        except (FileNotFoundError, subprocess.CalledProcessError, subprocess.TimeoutExpired) as exc:
            print(f"[red]job image FAILED[/red]: {exc}")
    else:
        print("[yellow]Set TASKFORGE_JOB_IMAGE to enable sandboxed training.[/yellow]")


@app.command()
def start() -> None:
    credentials = load_credentials()
    if not JOB_IMAGE:
        raise typer.BadParameter("Set TASKFORGE_JOB_IMAGE to a tested GPU runner image before starting.")
    subprocess.run(["docker", "image", "inspect", JOB_IMAGE], check=True, capture_output=True, timeout=10)
    subprocess.run(
        [
            "docker",
            "run",
            "--rm",
            "--gpus",
            "all",
            "--entrypoint",
            "nvidia-smi",
            JOB_IMAGE,
        ],
        check=True,
        capture_output=True,
        text=True,
        timeout=30,
    )

    stop_event = threading.Event()

    def maintain_heartbeat() -> None:
        while not stop_event.is_set():
            try:
                heartbeat(credentials)
            except requests.RequestException as exc:
                print(f"[red]Heartbeat failed:[/red] {exc}")
            stop_event.wait(20)

    heartbeat(credentials)
    heartbeat_thread = threading.Thread(target=maintain_heartbeat, daemon=True)
    heartbeat_thread.start()
    print(f"[green]Lender agent online.[/green] Polling {credentials['apiUrl']}")
    try:
        while True:
            try:
                response = api_request("GET", "/jobs/pending", credentials=credentials)
                for job in response.json().get("jobs", []):
                    run_job(job, credentials)
            except requests.RequestException as exc:
                print(f"[red]API request failed:[/red] {exc}")
            time.sleep(2)
    except KeyboardInterrupt:
        print("\n[yellow]Stopping lender agent.[/yellow]")
    finally:
        stop_event.set()
        heartbeat_thread.join(timeout=3)


@app.command()
def status() -> None:
    credentials = load_credentials()
    try:
        response = api_request("GET", f"/lenders/{credentials['lenderId']}", credentials=credentials)
        print(json.dumps({"connected": True, **response.json()["lender"]}, indent=2))
    except requests.RequestException as exc:
        raise typer.BadParameter(f"Could not reach TaskForge API: {exc}") from exc


@app.command()
def earnings(month: Optional[str] = None) -> None:
    credentials = load_credentials()
    try:
        response = api_request("GET", "/lenders/earnings", credentials=credentials)
        print(response.text)
    except requests.RequestException as exc:
        raise typer.BadParameter(f"Could not fetch earnings: {exc}") from exc


@app.command()
def stop() -> None:
    print("[yellow]Press Ctrl+C in the terminal running `taskforge start` to stop the agent.[/yellow]")


if __name__ == "__main__":
    app()
