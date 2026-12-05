from contextlib import contextmanager
from datetime import datetime
import subprocess
import tempfile
import re
import os
import io
import shutil
import tarfile
from typing import Any, Dict, List, Optional

class GitError(Exception):
    pass

_GIT_REF_RE = re.compile(r"^[A-Za-z0-9._/-]{1,128}$")

def validate_github_url(url: str) -> bool:
    pattern = r'^https://github\.com/[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+/?$'
    return bool(re.match(pattern, url))

def validate_git_ref(ref: str) -> bool:
    clean = (ref or "").strip()
    if not clean or clean.startswith("-") or clean.startswith("/") or clean.endswith("/") or clean.endswith(".lock"):
        return False
    if ".." in clean or "//" in clean or "@{" in clean:
        return False
    return bool(_GIT_REF_RE.match(clean))

def _scrub_token(text: str, token: Optional[str]) -> str:
    if not text or not token:
        return text
    return text.replace(token, "***")

@contextmanager
def _git_auth_env(github_token: Optional[str]):
    env = dict(os.environ)
    env["GIT_TERMINAL_PROMPT"] = "0"
    clean_tok = (github_token or "").strip()
    if not clean_tok:
        yield env
        return

    fd, askpass_path = tempfile.mkstemp(prefix="ca_askpass_", suffix=".sh")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as fp:
            fp.write(
                '#!/bin/sh\n'
                'case "$1" in\n'
                '  *Username*|*username*) echo "x-access-token" ;;\n'
                '  *) printf "%s\\n" "$CODEATLAS_GIT_TOKEN" ;;\n'
                'esac\n'
            )
        os.chmod(askpass_path, 0o700)
        env["GIT_ASKPASS"] = askpass_path
        env["CODEATLAS_GIT_TOKEN"] = clean_tok
        yield env
    finally:
        try:
            os.remove(askpass_path)
        except OSError:
            pass

MAX_ARCHIVE_BYTES = int(os.getenv("MAX_REPO_ARCHIVE_BYTES", str(200 * 1024 * 1024)))


def _download_github_archive(
    url: str,
    target_dir: str,
    github_token: Optional[str] = None,
    branch: Optional[str] = None,
):
    """Fallback for hosts without a git binary (e.g. serverless): fetch the default
    or specified branch as a tarball from the GitHub API and extract it into target_dir."""
    import httpx

    owner, repo = url.rstrip("/").split("/")[-2:]
    if repo.endswith(".git"):
        repo = repo[:-4]
    headers = {"Accept": "application/vnd.github+json", "User-Agent": "codeatlas"}
    token = (github_token or os.getenv("GITHUB_TOKEN") or "").strip()
    if token:
        headers["Authorization"] = f"Bearer {token}"
    ref_suffix = f"/{branch}" if branch else ""
    try:
        with httpx.Client(timeout=120.0, follow_redirects=True) as client:
            res = client.get(f"https://api.github.com/repos/{owner}/{repo}/tarball{ref_suffix}", headers=headers)
    except httpx.HTTPError as e:
        raise GitError(_scrub_token(f"Repository download failed: {e}", token))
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


def clone_repository(
    url: str,
    target_dir: str,
    github_token: Optional[str] = None,
    branch: Optional[str] = None,
    allow_local_repo: bool = False,
):
    is_local = allow_local_repo and os.path.isdir(url)
    if not is_local and not validate_github_url(url):
        raise GitError("Invalid GitHub URL format.")

    clean_branch = branch.strip() if branch else None
    if clean_branch and not validate_git_ref(clean_branch):
        raise GitError("Invalid Git branch or ref format.")

    if shutil.which("git") is None:
        return _download_github_archive(url, target_dir, github_token=github_token, branch=clean_branch)

    branch_args = ["--branch", clean_branch, "--single-branch"] if clean_branch else []
    clone_source = f"file://{os.path.abspath(url)}" if is_local else url

    with _git_auth_env(github_token) as env:
        try:
            # Shallow history (50 commits) gives Git Churn Hotspots without slowing cloning;
            # falls back to depth 1 if a remote restricts deeper shallow fetches.
            try:
                result = subprocess.run(
                    ["git", "clone", "--depth", "50", *branch_args, clone_source, target_dir],
                    capture_output=True,
                    text=True,
                    env=env,
                    check=True,
                    timeout=300,
                )
                return result.stdout
            except subprocess.CalledProcessError:
                if os.path.exists(target_dir):
                    for entry in os.listdir(target_dir):
                        p = os.path.join(target_dir, entry)
                        if os.path.isdir(p):
                            shutil.rmtree(p, ignore_errors=True)
                        else:
                            try:
                                os.remove(p)
                            except OSError:
                                pass
                result = subprocess.run(
                    ["git", "clone", "--depth", "1", *branch_args, clone_source, target_dir],
                    capture_output=True,
                    text=True,
                    env=env,
                    check=True,
                    timeout=300,
                )
                return result.stdout
        except subprocess.CalledProcessError as e:
            raise GitError(_scrub_token(f"Git clone failed: {e.stderr}", github_token))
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
