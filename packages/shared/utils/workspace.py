import tempfile
import os
import shutil
import uuid

WORKSPACES_ROOT = os.getenv("WORKSPACES_ROOT", "/tmp/codeatlas_workspaces")

def is_within_directory(target_path: str, base_dir: str) -> bool:
    """Return True only when target_path resolves strictly inside base_dir."""
    if not target_path or not base_dir:
        return False
    try:
        real_base = os.path.realpath(base_dir)
        real_target = os.path.realpath(target_path)
        return os.path.commonpath([real_base, real_target]) == real_base
    except (ValueError, OSError):
        return False

def get_workspace_dir(snapshot_id: str, create: bool = False) -> str:
    """Return the workspace path for snapshot_id; create the directory only when create=True."""
    path = os.path.join(WORKSPACES_ROOT, str(snapshot_id))
    if create:
        os.makedirs(path, exist_ok=True)
    return path

def cleanup_workspace(snapshot_id: str):
    if not snapshot_id:
        return
    path = os.path.join(WORKSPACES_ROOT, str(snapshot_id))
    real_root = os.path.realpath(WORKSPACES_ROOT)
    real_path = os.path.realpath(path)
    if (
        is_within_directory(real_path, real_root)
        and real_path != real_root
        and os.path.exists(real_path)
    ):
        shutil.rmtree(real_path, ignore_errors=True)


def read_snapshot_file(file_obj, workspace_dir: str):
    """Return the text of an analysed file.

    Reads from the workspace on disk when it is still there; otherwise falls back to the
    copy stored in the database during analysis (needed on serverless hosts where the
    workspace does not survive between requests). Returns None when neither is available.
    """
    file_path = os.path.join(workspace_dir, file_obj.path)
    if is_within_directory(file_path, workspace_dir) and os.path.isfile(file_path):
        with open(file_path, "r", encoding="utf-8") as f:
            return f.read()
    return getattr(file_obj, "content", None)
