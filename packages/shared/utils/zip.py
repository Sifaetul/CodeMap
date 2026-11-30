import os
import stat
import zipfile

from packages.shared.utils.workspace import is_within_directory

class ZipExtractionError(Exception):
    pass

MAX_ZIP_SIZE = 50 * 1024 * 1024 # 50 MB
MAX_EXTRACTED_SIZE = 200 * 1024 * 1024 # 200 MB
EXTRACT_CHUNK_SIZE = 64 * 1024

def is_safe_path(target_path: str, base_dir: str) -> bool:
    return is_within_directory(target_path, base_dir)

def extract_zip(file_path: str, target_dir: str, max_extracted_size: int = MAX_EXTRACTED_SIZE):
    if os.path.getsize(file_path) > MAX_ZIP_SIZE:
        raise ZipExtractionError("ZIP file exceeds maximum allowed size.")

    os.makedirs(target_dir, exist_ok=True)
    header_total = 0
    actual_total = 0

    with zipfile.ZipFile(file_path, "r") as zf:
        for zip_info in zf.infolist():
            unix_mode = (zip_info.external_attr >> 16) & 0o170000
            if stat.S_ISLNK(unix_mode) or unix_mode == 0o120000:
                raise ZipExtractionError("Symbolic links are not allowed in ZIP archives.")

            header_total += max(zip_info.file_size, 0)
            if header_total > max_extracted_size:
                raise ZipExtractionError("Extracted contents exceed maximum allowed size.")

            target_path = os.path.join(target_dir, zip_info.filename)
            if os.path.isabs(zip_info.filename) or not is_safe_path(target_path, target_dir):
                raise ZipExtractionError("Path traversal attempt detected in ZIP.")

            if zip_info.is_dir():
                os.makedirs(target_path, exist_ok=True)
                continue

            parent_dir = os.path.dirname(target_path)
            if parent_dir:
                os.makedirs(parent_dir, exist_ok=True)
            if not is_safe_path(target_path, target_dir):
                raise ZipExtractionError("Path traversal attempt detected in ZIP.")

            try:
                with zf.open(zip_info, "r") as src, open(target_path, "wb") as dst:
                    while True:
                        chunk = src.read(EXTRACT_CHUNK_SIZE)
                        if not chunk:
                            break
                        actual_total += len(chunk)
                        if actual_total > max_extracted_size:
                            raise ZipExtractionError("Extracted contents exceed maximum allowed size.")
                        dst.write(chunk)
            except Exception:
                if os.path.exists(target_path):
                    try:
                        os.remove(target_path)
                    except OSError:
                        pass
                raise
