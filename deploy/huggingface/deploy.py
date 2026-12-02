"""Upload Folia to a Hugging Face Docker Space, in one commit.

Uses the Hub API instead of `git push`, because the Hub refuses binary files (the demo PDFs) pushed over plain git.

    pip install huggingface_hub
    hf auth login                       # paste a token with "write" access
    python deploy/huggingface/deploy.py <your-username>/folia [--set-secret] [--dry-run]

--set-secret copies GEMINI_API_KEY from the local .env into the Space's secrets (it is never printed).
Without it, add the secret yourself under the Space's Settings → Variables and secrets.
--dry-run lists what would be uploaded and exits.
"""
from __future__ import annotations

import argparse
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
HERE = Path(__file__).resolve().parent

# never upload secrets, local data, build output or dependencies; the Docker build recreates what it needs
SKIP_DIRS = {".git", ".venv", "node_modules", "__pycache__", ".pytest_cache", ".ruff_cache",
             ".mypy_cache", ".idea", ".vscode", "deploy"}
SKIP_PATHS = {"frontend/dist", "backend/data", "backend/fixtures/live", "README.md"}  # README: the Space's own
SKIP_SUFFIXES = (".log", ".db", ".db-shm", ".db-wal", ".pyc", ".tsbuildinfo")


def wanted(rel: str) -> bool:
    parts = rel.split("/")
    if any(p in SKIP_DIRS for p in parts[:-1]):
        return False
    if any(rel == p or rel.startswith(p + "/") for p in SKIP_PATHS):
        return False
    name = parts[-1]
    if name == ".env" or (name.startswith(".env.") and name != ".env.example"):
        return False
    return not name.endswith(SKIP_SUFFIXES)


def files() -> list[str]:
    return sorted(rel for p in ROOT.rglob("*") if p.is_file() and wanted(rel := p.relative_to(ROOT).as_posix()))


def read_env_key(name: str) -> str | None:
    env = ROOT / ".env"
    if not env.exists():
        return None
    for line in env.read_text(encoding="utf-8").splitlines():
        if line.strip().startswith(f"{name}="):
            return line.split("=", 1)[1].strip().strip('"').strip("'") or None
    return None


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("space", help="e.g. your-username/folia")
    ap.add_argument("--set-secret", action="store_true", help="copy GEMINI_API_KEY from .env into the Space")
    ap.add_argument("--dry-run", action="store_true", help="list the files that would be uploaded")
    args = ap.parse_args()

    local = files()
    if args.dry_run:
        print("\n".join(local))
        size = sum((ROOT / f).stat().st_size for f in local)
        print(f"\n{len(local)} files, {size / 1e6:.1f} MB, plus the Space README")
        return 0

    from huggingface_hub import CommitOperationAdd, CommitOperationDelete, HfApi

    api = HfApi()
    api.create_repo(args.space, repo_type="space", space_sdk="docker", exist_ok=True)
    remote = set(api.list_repo_files(args.space, repo_type="space"))
    ops: list[CommitOperationAdd | CommitOperationDelete] = [
        CommitOperationAdd(path_in_repo=f, path_or_fileobj=str(ROOT / f)) for f in local]
    # the Space reads its settings (Docker SDK, port 8000) from this README's header
    ops.append(CommitOperationAdd(path_in_repo="README.md", path_or_fileobj=str(HERE / "README.md")))
    keep = set(local) | {"README.md", ".gitattributes"}
    ops += [CommitOperationDelete(path_in_repo=f) for f in sorted(remote - keep)]  # files removed locally
    print(f"Uploading {len(local) + 1} files to {args.space} …")
    api.create_commit(args.space, repo_type="space", operations=ops, commit_message="Deploy Folia")

    if args.set_secret:
        key = read_env_key("GEMINI_API_KEY")
        if not key:
            print("No GEMINI_API_KEY in .env, so no secret was set.", file=sys.stderr)
        else:
            api.add_space_secret(args.space, "GEMINI_API_KEY", key)
            print("GEMINI_API_KEY added as a Space secret.")
    sub = args.space.replace("/", "-").replace("_", "-").replace(".", "-").lower()
    print(f"Done. Build progress: https://huggingface.co/spaces/{args.space}\nApp (once built): https://{sub}.hf.space")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
