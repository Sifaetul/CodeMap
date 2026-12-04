from datetime import datetime
import subprocess
import re
import os
import io
import shutil
import tarfile
from typing import Any, Dict, List, Optional

class GitError(Exception):
    pass

def validate_github_url(url: str) -> bool:
    pattern = r'^https://github\.com/[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+/?$'
    return bool(re.match(pattern, url))

MAX_ARCHIVE_BYTES = int(os.getenv("MAX_REPO_ARCHIVE_BYTES", str(200 * 1024 * 1024)))


def _download_github_archive(url: str, target_dir: str):
    """Fallback for hosts without a git binary (e.g. serverless): fetch the default
    branch as a tarball from the GitHub API and extract it into target_dir."""
    import httpx

    owner, repo = url.rstrip("/").split("/")[-2:]
    if repo.endswith(".git"):
        repo = repo[:-4]
    headers = {"Accept": "application/vnd.github+json", "User-Agent": "codeatlas"}
    token = os.getenv("GITHUB_TOKEN")
    if token:
        headers["Authorization"] = f"Bearer {token}"
    try:
        with httpx.Client(timeout=120.0, follow_redirects=True) as client:
            res = client.get(f"https://api.github.com/repos/{owner}/{repo}/tarball", headers=headers)
    except httpx.HTTPError as e:
        raise GitError(f"Repository download failed: {e}")
    if res.status_code != 200:
        raise GitError(f"Repository download failed: HTTP {res.status_code}")
    if len(res.content) > MAX_ARCHIVE_BYTES:
        raise GitError("Repository archive is too large.")

    abs_target = os.path.abspath(target_dir)
    with tarfile.open(fileobj=io.BytesIO(res.content), mode="r:gz") as tar:
        for member in tar.getmembers():
            parts = member.name.split("/", 1)
            if len(parts) < 2 or not parts[1]:
                continue  # GitHub wraps everything in a single top-level folder
            if not (member.isfile() or member.isdir()):
                continue  # skip symlinks/devices
            dest = os.path.abspath(os.path.join(abs_target, parts[1]))
            if not dest.startswith(abs_target + os.sep):
                continue  # path traversal guard
            if member.isdir():
                os.makedirs(dest, exist_ok=True)
                continue
            os.makedirs(os.path.dirname(dest), exist_ok=True)
            src = tar.extractfile(member)
            if src is None:
                continue
            with src, open(dest, "wb") as out:
                shutil.copyfileobj(src, out)


def clone_repository(url: str, target_dir: str):
    if not validate_github_url(url):
        raise GitError("Invalid GitHub URL format.")

    if shutil.which("git") is None:
        return _download_github_archive(url, target_dir)
    
    try:
        # Shallow history (50 commits) gives Git Churn Hotspots without slowing cloning;
        # falls back to depth 1 if a remote restricts deeper shallow fetches.
        try:
            result = subprocess.run(
                ["git", "clone", "--depth", "50", url, target_dir],
                capture_output=True,
                text=True,
                check=True,
                timeout=300
            )
            return result.stdout
        except subprocess.CalledProcessError:
            result = subprocess.run(
                ["git", "clone", "--depth", "1", url, target_dir],
                capture_output=True,
                text=True,
                check=True,
                timeout=300
            )
            return result.stdout
    except subprocess.CalledProcessError as e:
        raise GitError(f"Git clone failed: {e.stderr}")
    except subprocess.TimeoutExpired:
        raise GitError("Git clone timed out.")


def collect_git_churn(workspace_dir: str, max_commits: int = 50) -> Dict[str, Any]:
    """Read recent commit history and per-file line churn from a cloned git workspace."""
    if not workspace_dir or shutil.which("git") is None:
        return {"head_commit": None, "commits": []}
    if not os.path.isdir(os.path.join(workspace_dir, ".git")):
        return {"head_commit": None, "commits": []}

    head_commit: Optional[str] = None
    try:
        head_res = subprocess.run(
            ["git", "-C", workspace_dir, "rev-parse", "HEAD"],
            capture_output=True,
            text=True,
            check=True,
            timeout=10,
        )
        head_commit = head_res.stdout.strip() or None
    except Exception:
        pass

    commits: List[Dict[str, Any]] = []
    try:
        log_res = subprocess.run(
            [
                "git",
                "-C",
                workspace_dir,
                "log",
                f"-n{max(1, min(100, max_commits))}",
                "--numstat",
                "--format=__CODEATLAS_COMMIT__|%H|%an|%aI|%s",
            ],
            capture_output=True,
            text=True,
            errors="replace",
            check=True,
            timeout=20,
        )
    except Exception:
        return {"head_commit": head_commit, "commits": []}

    current: Optional[Dict[str, Any]] = None
    for raw_line in log_res.stdout.splitlines():
        if raw_line.startswith("__CODEATLAS_COMMIT__|"):
            parts = raw_line.split("|", 4)
            commit_hash = parts[1] if len(parts) > 1 else ""
            author = parts[2] if len(parts) > 2 else ""
            date_str = parts[3] if len(parts) > 3 else ""
            message = parts[4] if len(parts) > 4 else ""
            parsed_dt = None
            if date_str:
                try:
                    parsed_dt = datetime.fromisoformat(date_str.replace("Z", "+00:00"))
                except ValueError:
                    parsed_dt = None
            current = {
                "hash": commit_hash,
                "author": author[:120],
                "date": parsed_dt,
                "message": message[:300],
                "changes": [],
            }
            commits.append(current)
            continue

        if current is None or not raw_line.strip():
            continue
        cols = raw_line.split("\t")
        if len(cols) >= 3:
            add_s, del_s, rel_path = cols[0], cols[1], cols[-1].replace("\\", "/").strip()
            if not rel_path or rel_path.startswith("../"):
                continue
            additions = int(add_s) if add_s.isdigit() else 0
            deletions = int(del_s) if del_s.isdigit() else 0
            current["changes"].append({
                "path": rel_path,
                "additions": additions,
                "deletions": deletions,
                "status": "MODIFIED",
            })

    return {"head_commit": head_commit, "commits": commits}
