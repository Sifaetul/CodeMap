# Known Limitations

1. **Tree-Sitter Fallback & Dynamic Constructs**:
   - Python uses stdlib `ast` and JS/TS/TSX/Go/Java use Tree-sitter (`ts_engine.py`) with safe regex/brace-matching fallback if a grammar wheel is unavailable in a custom runtime. Macro-generated code, reflection, and runtime metaprogramming still produce partial static call edges.
2. **Dynamic & Duck-Typed Dispatch**:
   - Call resolution (`pipeline.py`) resolves local scope, explicit imports, and unique global symbols statically; runtime polymorphism and dependency injection containers cannot always be inferred statically.
3. **Ephemeral Private GitHub Access (PAT)**:
   - Private GitHub cloning and branch comparison accept an optional Personal Access Token via transient request payload (`GIT_ASKPASS` / Bearer header) or optional `GITHUB_CLIENT_ID`/`GITHUB_CLIENT_SECRET` OAuth config, stored only in browser `sessionStorage` and never persisted in the database.
4. **Stored File Size Cap**:
   - Files larger than `MAX_STORED_FILE_BYTES` (512 KB) or binary files are skipped from `files.content` database persistence to protect database storage and memory limits.
5. **Hybrid Search vs Dense Embeddings**:
   - Runtime search uses pure-Python TF-IDF cosine similarity (`hybrid_code_search`) by default to keep serverless bundles lightweight and fast; dense `sentence-transformers` embeddings (`embeddings.py`) require the full Docker worker/API environment.
