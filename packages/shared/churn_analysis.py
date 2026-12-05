"""Git churn hotspot ("Bug Magnet") analytics and external GitHub/editor link builders."""
from typing import Any, Dict, List, Optional
from uuid import UUID
from sqlalchemy.orm import Session

from packages.shared.graph_algorithms import compute_cyclomatic_complexity
from packages.shared.models import (
    CodeEntity,
    GitCommit,
    GitFileChange,
    Project,
    Repository,
    RepositorySnapshot,
)
from packages.shared.models.code_entity import File


def build_github_blob_url(
    repo_url: Optional[str],
    commit_hash: Optional[str],
    file_path: str,
    start_line: Optional[int] = None,
    end_line: Optional[int] = None,
) -> Optional[str]:
    """Construct a deep-link to GitHub blob view at the analyzed commit or HEAD."""
    if not repo_url or "github.com/" not in repo_url or not file_path:
        return None
    clean_repo = repo_url.strip().rstrip("/")
    if clean_repo.endswith(".git"):
        clean_repo = clean_repo[:-4]
    ref = commit_hash if (commit_hash and commit_hash != "demo-v1" and "/" not in commit_hash) else "main"
    clean_path = file_path.lstrip("/")
    anchor = ""
    if start_line and start_line > 0:
        anchor = f"#L{start_line}-L{end_line}" if end_line and end_line >= start_line else f"#L{start_line}"
    return f"{clean_repo}/blob/{ref}/{clean_path}{anchor}"


def _latest_snapshot_with_repo(db: Session, project: Project):
    return (
        db.query(RepositorySnapshot, Repository)
        .join(Repository, RepositorySnapshot.repository_id == Repository.id)
        .filter(Repository.project_id == project.id)
        .order_by(RepositorySnapshot.created_at.desc())
        .first()
    )


def get_file_churn_metrics(
    db: Session,
    snapshot_id: UUID,
    file_id: Optional[UUID] = None,
) -> Dict[UUID, Dict[str, Any]]:
    """Aggregate per-file commits, line deltas, authors, and last commit timestamp."""
    query = (
        db.query(GitFileChange, GitCommit)
        .join(GitCommit, GitFileChange.commit_id == GitCommit.id)
        .filter(GitCommit.snapshot_id == snapshot_id)
    )
    if file_id is not None:
        query = query.filter(GitFileChange.file_id == file_id)
    rows = query.all()
    agg: Dict[UUID, Dict[str, Any]] = {}
    for ch, gc in rows:
        entry = agg.get(ch.file_id)
        if not entry:
            entry = {
                "commit_hashes": set(),
                "additions": 0,
                "deletions": 0,
                "authors": set(),
                "last_author": None,
                "last_commit_at": None,
                "last_message": None,
            }
            agg[ch.file_id] = entry
        entry["commit_hashes"].add(gc.hash)
        entry["additions"] += int(ch.additions or 0)
        entry["deletions"] += int(ch.deletions or 0)
        if gc.author:
            entry["authors"].add(gc.author)
        if gc.date and (entry["last_commit_at"] is None or gc.date > entry["last_commit_at"]):
            entry["last_commit_at"] = gc.date
            entry["last_author"] = gc.author
            entry["last_message"] = gc.message
        elif entry["last_author"] is None and gc.author:
            entry["last_author"] = gc.author
            entry["last_message"] = gc.message

    out: Dict[UUID, Dict[str, Any]] = {}
    for fid, data in agg.items():
        commits = len(data["commit_hashes"])
        adds = data["additions"]
        dels = data["deletions"]
        out[fid] = {
            "commits": commits,
            "additions": adds,
            "deletions": dels,
            "lines_changed": adds + dels,
            "authors_count": len(data["authors"]),
            "last_author": data["last_author"],
            "last_commit_at": data["last_commit_at"].isoformat() if data["last_commit_at"] else None,
            "last_message": data["last_message"],
        }
    return out


def build_churn_hotspots(db: Session, project: Project) -> Dict[str, Any]:
    """Compute Bug Magnet hotspots combining Git churn history with cyclomatic complexity."""
    row = _latest_snapshot_with_repo(db, project)
    if not row:
        return {
            "is_git_backed": False,
            "repo_url": None,
            "commit_hash": None,
            "total_commits": 0,
            "bug_magnet_count": 0,
            "hotspots": [],
            "node_churn": {},
        }

    snapshot, repo = row
    files = db.query(File).filter(File.snapshot_id == snapshot.id).all()
    entities = db.query(CodeEntity).filter(CodeEntity.snapshot_id == snapshot.id).all()
    commits_count = db.query(GitCommit).filter(GitCommit.snapshot_id == snapshot.id).count()
    file_churn = get_file_churn_metrics(db, snapshot.id)

    ents_by_file: Dict[UUID, List[CodeEntity]] = {}
    for e in entities:
        ents_by_file.setdefault(e.file_id, []).append(e)

    hotspots: List[Dict[str, Any]] = []
    node_churn: Dict[str, Dict[str, Any]] = {}

    for f in files:
        if f.is_generated:
            continue
        metrics = file_churn.get(f.id)
        if not metrics:
            continue
        max_cc = 1
        if f.content:
            lines = f.content.splitlines()
            fn_ents = [e for e in ents_by_file.get(f.id, []) if e.type in ("function", "method") and e.start_line and e.end_line]
            if fn_ents:
                for fe in fn_ents:
                    snippet = "\n".join(lines[fe.start_line - 1 : fe.end_line])
                    max_cc = max(max_cc, compute_cyclomatic_complexity(snippet))
            else:
                max_cc = compute_cyclomatic_complexity(f.content)

        commits = metrics["commits"]
        lines_changed = metrics["lines_changed"]
        bug_magnet_score = round(commits * max(1.0, max_cc * 0.65) + min(20.0, lines_changed / 35.0), 1)
        is_bug_magnet = commits >= 3 or (commits >= 2 and max_cc >= 4)

        item = {
            "file_id": f"file-{f.id}",
            "file_path": f.path,
            "file_name": f.path.split("/")[-1],
            "language": f.language or "code",
            "commits": commits,
            "additions": metrics["additions"],
            "deletions": metrics["deletions"],
            "lines_changed": lines_changed,
            "authors_count": metrics["authors_count"],
            "last_author": metrics["last_author"],
            "last_commit_at": metrics["last_commit_at"],
            "max_complexity": max_cc,
            "bug_magnet_score": bug_magnet_score,
            "is_bug_magnet": is_bug_magnet,
            "github_url": build_github_blob_url(repo.url if repo.source_type == "github" else None, snapshot.commit_hash, f.path),
        }
        hotspots.append(item)

        node_meta = {
            "commits": commits,
            "bug_magnet_score": bug_magnet_score,
            "is_bug_magnet": is_bug_magnet,
        }
        node_churn[f"file-{f.id}"] = node_meta
        for fe in ents_by_file.get(f.id, []):
            node_churn[str(fe.id)] = node_meta
        if "/" in f.path:
            cur_folder = ""
            for p in f.path.split("/")[:-1]:
                cur_folder = f"{cur_folder}/{p}" if cur_folder else p
                fk = f"folder-{cur_folder}"
                existing_f = node_churn.get(fk)
                if not existing_f or bug_magnet_score > existing_f["bug_magnet_score"]:
                    node_churn[fk] = {
                        "commits": max(commits, existing_f["commits"] if existing_f else 0),
                        "bug_magnet_score": bug_magnet_score,
                        "is_bug_magnet": is_bug_magnet or bool(existing_f and existing_f["is_bug_magnet"]),
                    }

    hotspots.sort(key=lambda h: (-h["bug_magnet_score"], -h["commits"], h["file_path"]))
    return {
        "is_git_backed": repo.source_type == "github" or commits_count > 0,
        "repo_url": repo.url if repo.source_type == "github" else None,
        "commit_hash": snapshot.commit_hash,
        "total_commits": commits_count,
        "bug_magnet_count": sum(1 for h in hotspots if h["is_bug_magnet"]),
        "hotspots": hotspots[:30],
        "node_churn": node_churn,
    }
