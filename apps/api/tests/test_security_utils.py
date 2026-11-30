import os
import zipfile
import pytest

from apps.api.routes.graph import _is_safe_path
from packages.shared.utils.workspace import is_within_directory, read_snapshot_file
from packages.shared.utils.zip import ZipExtractionError, extract_zip, is_safe_path


def test_is_within_directory_blocks_prefix_collision(tmp_path):
    base = tmp_path / "snap1"
    sibling = tmp_path / "snap1_evil"
    base.mkdir()
    sibling.mkdir()
    secret = sibling / "secret.txt"
    secret.write_text("top-secret", encoding="utf-8")

    assert is_within_directory(str(base / "main.py"), str(base)) is True
    assert is_within_directory(str(secret), str(base)) is False
    assert is_safe_path(str(secret), str(base)) is False
    assert _is_safe_path(str(secret), str(base)) is False


def test_is_within_directory_blocks_symlink_escape(tmp_path):
    base = tmp_path / "workspace"
    outside = tmp_path / "outside"
    base.mkdir()
    outside.mkdir()
    outside_file = outside / "key.pem"
    outside_file.write_text("private", encoding="utf-8")

    link_path = base / "escape"
    os.symlink(str(outside_file), str(link_path))

    assert is_within_directory(str(link_path), str(base)) is False

    class FakeFile:
        path = "escape"
        content = "db-fallback"

    # Must not read symlink target outside workspace_dir
    assert read_snapshot_file(FakeFile(), str(base)) == "db-fallback"


def test_extract_zip_rejects_traversal_and_absolute_paths(tmp_path):
    zip_path = tmp_path / "evil.zip"
    target = tmp_path / "out"
    with zipfile.ZipFile(zip_path, "w") as zf:
        zf.writestr("../escape.txt", "boom")

    with pytest.raises(ZipExtractionError, match="Path traversal"):
        extract_zip(str(zip_path), str(target))


def test_extract_zip_rejects_symlink_entries(tmp_path):
    zip_path = tmp_path / "symlink.zip"
    target = tmp_path / "out"
    with zipfile.ZipFile(zip_path, "w") as zf:
        info = zipfile.ZipInfo("bad_link")
        info.create_system = 3  # Unix
        info.external_attr = 0o120777 << 16
        zf.writestr(info, "/etc/passwd")

    with pytest.raises(ZipExtractionError, match="Symbolic links"):
        extract_zip(str(zip_path), str(target))


def test_extract_zip_enforces_actual_streamed_byte_limit(tmp_path):
    zip_path = tmp_path / "bomb.zip"
    target = tmp_path / "out"
    payload = b"A" * (128 * 1024)  # 128 KB uncompressed
    with zipfile.ZipFile(zip_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("big.txt", payload)

    with pytest.raises(ZipExtractionError, match="maximum allowed size"):
        extract_zip(str(zip_path), str(target), max_extracted_size=64 * 1024)

    assert not (target / "big.txt").exists()


def test_extract_zip_extracts_valid_archive(tmp_path):
    zip_path = tmp_path / "good.zip"
    target = tmp_path / "out"
    with zipfile.ZipFile(zip_path, "w") as zf:
        zf.writestr("src/app.py", "print('ok')\n")

    extract_zip(str(zip_path), str(target))
    assert (target / "src" / "app.py").read_text(encoding="utf-8") == "print('ok')\n"


def test_workspace_dir_create_flag_and_cleanup(tmp_path, monkeypatch):
    from packages.shared.utils import workspace as ws_mod

    root = tmp_path / "workspaces"
    monkeypatch.setattr(ws_mod, "WORKSPACES_ROOT", str(root))

    # Default create=False must NOT create directories on read-only paths
    read_path = ws_mod.get_workspace_dir("snap-read")
    assert not os.path.exists(read_path)

    # create=True creates the directory, and cleanup_workspace deletes only that snapshot
    ws_mod.get_workspace_dir("snap-a", create=True)
    ws_b = ws_mod.get_workspace_dir("snap-b", create=True)
    assert os.path.isdir(ws_b)

    ws_mod.cleanup_workspace("snap-b")
    assert not os.path.exists(ws_b)
    assert os.path.isdir(root)
    assert os.path.isdir(os.path.join(str(root), "snap-a"))

    # Empty or '.' snapshot_id must never delete WORKSPACES_ROOT itself
    ws_mod.cleanup_workspace("")
    ws_mod.cleanup_workspace(".")
    assert os.path.isdir(root)

