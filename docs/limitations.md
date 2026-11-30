# Known Limitations

1. **Regex-Based Polyglot Parsers (`JS/TS`, `Go`, `Java`)**:
   - Python uses the standard library `ast` module, whereas JavaScript/TypeScript, Go, and Java use regex + brace-matching heuristics (`brace_utils.py`). Complex multi-line generics, macro-generated code, or dynamic metaprogramming may produce partial entity edges.
2. **Dynamic & Duck-Typed Dispatch**:
   - Call resolution (`pipeline.py`) resolves local scope, explicit imports, and unique global symbols statically; runtime polymorphism, dependency injection containers, and reflection calls cannot be resolved statically.
3. **Public GitHub Cloning Only (Default)**:
   - `clone_repository` clones public `https://github.com/<owner>/<repo>` URLs; private repositories require uploading a `.zip` archive or configuring SSH/PAT credentials in the runtime environment.
4. **Stored File Size Cap**:
   - Files larger than `MAX_STORED_FILE_BYTES` (512 KB) or binary files are skipped from `files.content` database persistence to protect database storage and memory limits.
5. **Hybrid Search vs Dense Embeddings**:
   - Runtime search uses pure-Python TF-IDF cosine similarity (`hybrid_code_search`) by default to keep serverless bundles lightweight and fast; dense `sentence-transformers` embeddings (`embeddings.py`) require the full Docker worker/API environment.
