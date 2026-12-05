from sqlalchemy.orm import Session
from packages.shared.models import (
    AnalysisJob, File, CodeEntity, ClassEntity, FunctionEntity, Module,
    Dependency, CallRelationship, AnalysisFinding, ApiEndpoint, DatabaseEntity,
    GitCommit, GitFileChange, RepositorySnapshot,
)
from packages.shared.utils.git import collect_git_churn
from apps.analyzer.scanner import RepositoryScanner
from apps.analyzer.discovery import discover_endpoints_and_models
from apps.analyzer.parsers import get_parser_for_path, detect_language
from apps.analyzer.algorithms import (
    detect_cycles, compute_pagerank, compute_coupling_metrics,
    detect_dead_code, compute_cyclomatic_complexity
)
import os
import uuid
from collections import defaultdict

MAX_STORED_FILE_BYTES = 512 * 1024


def _is_test_file(rel_path: str) -> bool:
    """Identify test/spec files so dead-code detection treats them as entrypoints."""
    norm = rel_path.replace("\\", "/")
    parts = [p.lower() for p in norm.split("/") if p]
    base = parts[-1] if parts else ""
    raw_base = norm.split("/")[-1] if norm else ""
    if any(p in ("test", "tests", "__tests__", "spec", "specs") for p in parts[:-1]):
        return True
    return (
        base.startswith("test_")
        or base == "conftest.py"
        or base.endswith((
            "_test.py", "_test.go",
            ".test.ts", ".test.tsx", ".test.js", ".test.jsx",
            ".spec.ts", ".spec.tsx", ".spec.js", ".spec.jsx",
        ))
        or raw_base.endswith(("Test.java", "Tests.java", "Spec.java"))
    )


def _is_generated_file(rel_path: str) -> bool:
    """Identify build artifacts, bundles, lockfiles, or auto-generated code."""
    norm = rel_path.replace("\\", "/")
    parts = [p.lower() for p in norm.split("/") if p]
    base = parts[-1] if parts else ""
    if any(p in ("__generated__", "generated", "dist", "build", "migrations", "alembic") for p in parts[:-1]):
        return True
    if base in ("package-lock.json", "yarn.lock", "pnpm-lock.yaml", "poetry.lock", "cargo.lock"):
        return True
    return base.endswith((
        ".min.js", ".min.css", ".pb.go", "_pb2.py", "_pb2_grpc.py",
        ".generated.ts", ".generated.tsx", ".d.ts",
    ))


def _attach_text_content(file_record: File, abs_path: str):
    """Keep the text of every small text file so the project can be downloaded and
    viewed later even when the workspace is gone (serverless). Binaries are flagged."""
    try:
        size = os.path.getsize(abs_path)
        file_record.size_bytes = size
        if size > MAX_STORED_FILE_BYTES:
            return
        with open(abs_path, "rb") as fh:
            raw = fh.read()
        if b"\x00" in raw[:8192]:
            file_record.is_binary = True
            return
        text = raw.decode("utf-8")
        file_record.content = text
        file_record.line_count = text.count("\n") + (1 if text and not text.endswith("\n") else 0)
    except UnicodeDecodeError:
        file_record.is_binary = True
    except OSError:
        pass


def _resolve_import_target(src_rel_path: str, imp: dict, module_records: dict):
    """Resolve Python dotted imports as well as JS/TS relative (./, ../) and alias (@/) imports."""
    module_spec = (imp.get("module") or "").strip()
    imp_name = (imp.get("name") or "").strip()

    # 1. JS/TS relative imports (./foo, ../bar/baz)
    if module_spec.startswith(("./", "../")):
        base_dir = os.path.dirname(src_rel_path)
        joined = os.path.normpath(os.path.join(base_dir, module_spec)).replace("\\", "/")
        candidates = [
            joined,
            f"{joined}.ts", f"{joined}.tsx", f"{joined}.js", f"{joined}.jsx", f"{joined}.mjs",
            f"{joined}/index.ts", f"{joined}/index.tsx", f"{joined}/index.js",
            joined.replace("/", "."),
            f"{joined}/index".replace("/", "."),
        ]
        for cand in candidates:
            if cand in module_records:
                return module_records[cand]

    # 2. Alias imports (@/components/Foo -> .../src/components/Foo or .../components/Foo)
    if module_spec.startswith("@/"):
        alias_rel = module_spec[2:].strip("/")
        alias_dot = alias_rel.replace("/", ".")
        for key, mod_id in module_records.items():
            norm_key = key.replace("\\", "/")
            stem = os.path.splitext(norm_key)[0]
            if (
                stem.endswith(f"/src/{alias_rel}")
                or stem.endswith(f"/{alias_rel}")
                or stem == f"src/{alias_rel}"
                or stem == alias_rel
                or key.endswith(f".{alias_dot}")
                or key == alias_dot
            ):
                return mod_id

    # 3. Direct & Python dotted prefix match (e.g., utils.common.execute -> utils.common)
    for candidate in (module_spec, imp_name):
        if not candidate:
            continue
        if candidate in module_records:
            return module_records[candidate]
        parts = candidate.split(".")
        for i in range(len(parts), 0, -1):
            prefix = ".".join(parts[:i])
            if prefix in module_records:
                return module_records[prefix]

    return None


def _report_progress(db: Session, job: AnalysisJob, percent: int, stage: str):
    """Persist progress so the UI can poll it; only commits when the value changes."""
    value = f"{max(0, min(100, int(percent)))}%"
    if job.progress == value and job.current_stage == stage:
        return
    job.progress = value
    job.current_stage = stage
    db.commit()


def run_analysis_pipeline(db: Session, snapshot_id: str, workspace_dir: str, job: AnalysisJob):
    parsed_snapshot_uuid = uuid.UUID(snapshot_id)

    # --- PHASE 1: SCANNING ---
    job.current_stage = "SCANNING"
    job.progress = "15%"
    db.commit()
    
    scanner = RepositoryScanner(workspace_dir)
    files_by_ext = scanner.scan()
    
    file_records = {}
    for ext, rel_paths in files_by_ext.items():
        for rel_path in rel_paths:
            f = File(
                snapshot_id=parsed_snapshot_uuid,
                path=rel_path,
                language=detect_language(rel_path),
                is_test=_is_test_file(rel_path),
                is_generated=_is_generated_file(rel_path),
            )
            _attach_text_content(f, os.path.join(workspace_dir, rel_path))
            db.add(f)
            file_records[rel_path] = f
            
    db.commit()

    # --- PHASE 2: PARSING (Polyglot: Python & JavaScript/TypeScript) ---
    job.current_stage = "PARSING"
    job.progress = "40%"
    db.commit()
    
    # Collect all parseable files
    parseable_files = [
        path for path in file_records.keys()
        if get_parser_for_path(path) is not None
    ]
    
    parsed_results = []
    module_records = {}  # rel_path / module_name -> module CodeEntity.id
    all_entity_ids = []
    entrypoint_ids = set()
    
    total_parseable = max(1, len(parseable_files))
    for idx, rel_path in enumerate(parseable_files):
        _report_progress(db, job, 40 + 30 * idx / total_parseable, "PARSING")
        abs_path = os.path.join(workspace_dir, rel_path)
        file_record = file_records[rel_path]
        parser = get_parser_for_path(rel_path)
        if not parser:
            continue
        
        # Create a top-level Module CodeEntity representing the file
        module_name = os.path.splitext(rel_path)[0].replace("/", ".")
        module_ce = CodeEntity(
            snapshot_id=parsed_snapshot_uuid,
            file_id=file_record.id,
            name=module_name,
            type="module",
            start_line=1,
            end_line=file_record.line_count or 1
        )
        db.add(module_ce)
        db.flush()
        db.add(Module(id=module_ce.id))
        module_records[rel_path] = module_ce.id
        module_records[module_name] = module_ce.id
        all_entity_ids.append(str(module_ce.id))

        # Check if entrypoint file (main, index, app, tests, or generated bundles)
        base_filename = os.path.basename(rel_path).lower()
        if (
            file_record.is_test
            or file_record.is_generated
            or any(base_filename.startswith(p) for p in ["main.", "index.", "app.", "server."])
        ):
            entrypoint_ids.add(str(module_ce.id))

        try:
            with open(abs_path, 'r', encoding='utf-8') as f_in:
                content = f_in.read()
            if len(content.encode("utf-8")) <= MAX_STORED_FILE_BYTES:
                file_record.content = content
            else:
                file_record.content = None
                
            result = parser.parse(content, rel_path)
            
            # Map entity names (and qualified class.method scopes) to their DB IDs for this file
            entity_id_map = {}
            qualified_entity_map = {}
            class_id_map = {}
            line_entity_map = {}
            
            for ent in result["entities"]:
                parent_id = class_id_map.get(ent.get("scope"), module_ce.id) if ent.get("scope") else module_ce.id
                ce = CodeEntity(
                    snapshot_id=parsed_snapshot_uuid,
                    file_id=file_record.id,
                    parent_id=parent_id,
                    name=ent["name"],
                    type=ent["type"],
                    start_line=ent["start_line"],
                    end_line=ent["end_line"],
                )
                db.add(ce)
                db.flush()
                # Preserve top-level / first-seen name lookup without clobbering across classes
                if not ent.get("scope") or ent["name"] not in entity_id_map:
                    entity_id_map[ent["name"]] = ce.id
                if ent.get("qualified_name"):
                    qualified_entity_map[ent["qualified_name"]] = ce.id
                if ent.get("start_line"):
                    line_entity_map[(ent["name"], ent["start_line"])] = ce.id
                all_entity_ids.append(str(ce.id))
                
                if (
                    file_record.is_test
                    or file_record.is_generated
                    or ent["name"] in ["main", "handler", "default", "App"]
                ):
                    entrypoint_ids.add(str(ce.id))

                if ent["type"] == "class":
                    class_id_map[ent.get("qualified_name") or ent["name"]] = ce.id
                    db.add(ClassEntity(id=ce.id))
                elif ent["type"] == "function":
                    db.add(FunctionEntity(id=ce.id, is_async=bool(ent.get("is_async", False))))

                # Flag high cyclomatic complexity hotspots for non-generated code
                if (
                    not file_record.is_generated
                    and ent["type"] in ("function", "method")
                    and ent.get("start_line")
                    and ent.get("end_line")
                ):
                    snippet_lines = content.splitlines()[ent["start_line"] - 1 : ent["end_line"]]
                    complexity = compute_cyclomatic_complexity("\n".join(snippet_lines))
                    if complexity >= 10:
                        db.add(AnalysisFinding(
                            snapshot_id=parsed_snapshot_uuid,
                            type="HIGH_COMPLEXITY",
                            severity="WARNING",
                            description=f"Function '{ent['name']}' in {rel_path} has cyclomatic complexity {complexity}.",
                            evidence={"file": rel_path, "entity": ent["name"], "complexity": complexity},
                            confidence=0.95,
                        ))

            # Discover API route endpoints and ORM database models
            if not file_record.is_test and not file_record.is_generated:
                discovered = discover_endpoints_and_models(content, rel_path, file_record.language)
                for ep in discovered["endpoints"]:
                    ep_entity_id = (
                        line_entity_map.get((ep["target_name"], ep["start_line"]))
                        or (entity_id_map.get(ep["target_name"]) if ep.get("target_name") else None)
                        or module_ce.id
                    )
                    entrypoint_ids.add(str(ep_entity_id))
                    db.add(ApiEndpoint(
                        snapshot_id=parsed_snapshot_uuid,
                        entity_id=ep_entity_id,
                        method=ep["method"],
                        route=ep["route"],
                        framework=ep.get("framework"),
                        confidence=ep.get("confidence", 0.9),
                    ))
                for model_info in discovered["db_entities"]:
                    model_entity_id = (
                        line_entity_map.get((model_info["target_name"], model_info["start_line"]))
                        or entity_id_map.get(model_info["target_name"])
                        or module_ce.id
                    )
                    entrypoint_ids.add(str(model_entity_id))
                    db.add(DatabaseEntity(
                        snapshot_id=parsed_snapshot_uuid,
                        entity_id=model_entity_id,
                        name=model_info["name"],
                        type=model_info["type"],
                    ))
            
            parsed_results.append({
                "file_id": file_record.id,
                "rel_path": rel_path,
                "module_name": module_name,
                "module_id": module_ce.id,
                "entity_id_map": entity_id_map,
                "qualified_entity_map": qualified_entity_map,
                "imports": result["imports"],
                "calls": result["calls"]
            })
                    
        except Exception as e:
            print(f"Pipeline error processing {rel_path}: {e}")
            
    db.commit()

    # --- PHASE 3: GRAPH BUILDING ---
    job.current_stage = "GRAPH_BUILDING"
    job.progress = "70%"
    db.commit()
    
    # 1. Build Entity Lookup indexes to prevent cross-file collision
    entities_by_name = defaultdict(list)
    for file_result in parsed_results:
        for name, entity_id in file_result["entity_id_map"].items():
            entities_by_name[name].append((file_result["rel_path"], entity_id))
            
    # 2. Persist Module Dependencies from Imports
    for file_result in parsed_results:
        src_module_id = file_result["module_id"]
        
        for imp in file_result["imports"]:
            matched_target_id = _resolve_import_target(file_result["rel_path"], imp, module_records)

            if matched_target_id and matched_target_id != src_module_id:
                existing_dep = db.query(Dependency).filter_by(
                    snapshot_id=parsed_snapshot_uuid,
                    source_id=src_module_id,
                    target_id=matched_target_id,
                    type="IMPORTS"
                ).first()
                if not existing_dep:
                    db.add(Dependency(
                        snapshot_id=parsed_snapshot_uuid,
                        source_id=src_module_id,
                        target_id=matched_target_id,
                        type="IMPORTS",
                        line_number=imp.get("line")
                    ))

    # 3. Add Call Relationships with collision-free resolution
    total_results = max(1, len(parsed_results))
    for result_idx, file_result in enumerate(parsed_results):
        _report_progress(db, job, 72 + 18 * result_idx / total_results, "GRAPH_BUILDING")
        local_entity_map = file_result["entity_id_map"]
        local_qualified_map = file_result.get("qualified_entity_map", {})
        imported_names = {imp["name"].split(".")[-1]: imp["name"] for imp in file_result["imports"]}
        
        for call in file_result["calls"]:
            caller_id = (
                local_qualified_map.get(call.get("caller_qualified"))
                or local_entity_map.get(call["caller"])
            )
            if not caller_id:
                continue

            callee_name = call["callee"]
            target_id = None

            # Step A0: Same-class qualified lookup for self/cls method calls
            if call.get("is_self_call") and call.get("caller_scope"):
                target_id = local_qualified_map.get(f"{call['caller_scope']}.{callee_name}")

            # Step A: Local scope resolution
            if target_id is None and callee_name in local_entity_map:
                target_id = local_entity_map[callee_name]
            
            # Step B: Explicit Import Resolution
            elif callee_name in imported_names:
                full_import_name = imported_names[callee_name]
                candidates = entities_by_name.get(callee_name, [])
                for candidate_path, cand_id in candidates:
                    cand_mod = os.path.splitext(candidate_path)[0].replace("/", ".")
                    if full_import_name.startswith(cand_mod) or cand_mod.endswith(full_import_name.rsplit(".", 1)[0]):
                        target_id = cand_id
                        break
            
            # Step C: Unique Global Match
            elif len(entities_by_name.get(callee_name, [])) == 1:
                target_id = entities_by_name[callee_name][0][1]

            if target_id:
                existing = db.query(CallRelationship).filter_by(
                    snapshot_id=parsed_snapshot_uuid,
                    caller_id=caller_id,
                    callee_id=target_id
                ).first()
                if not existing:
                    db.add(CallRelationship(
                        snapshot_id=parsed_snapshot_uuid,
                        caller_id=caller_id,
                        callee_id=target_id,
                        resolution_status="RESOLVED",
                        line_number=call.get("line")
                    ))
            else:
                db.add(CallRelationship(
                    snapshot_id=parsed_snapshot_uuid,
                    caller_id=caller_id,
                    callee_id=None,
                    callee_name=callee_name,
                    resolution_status="UNRESOLVED",
                    line_number=call.get("line")
                ))

    # 4. Deep Graph Algorithms & Architecture Smells
    _report_progress(db, job, 92, "DETECTING_PATTERNS")
    call_edges = [
        (str(c.caller_id), str(c.callee_id))
        for c in db.query(CallRelationship).filter(
            CallRelationship.snapshot_id == parsed_snapshot_uuid,
            CallRelationship.callee_id.isnot(None)
        ).all()
    ]
    
    # A. Circular Dependency Detection (Tarjan SCC)
    cycles = detect_cycles(call_edges)
    for cycle in cycles:
        db.add(AnalysisFinding(
            snapshot_id=parsed_snapshot_uuid,
            type="CIRCULAR_DEPENDENCY",
            severity="WARNING",
            description=f"Circular dependency detected between {len(cycle)} entities in call graph.",
            confidence=1.0
        ))

    # B. Dead Code / Orphan Analysis
    dead_nodes = detect_dead_code(all_entity_ids, call_edges, entrypoints=entrypoint_ids)
    for dead_id in dead_nodes[:20]: # Cap top 20 to avoid overwhelming findings
        dead_uuid = uuid.UUID(dead_id)
        ent = db.query(CodeEntity).filter_by(id=dead_uuid).first()
        if ent and ent.type in ["function", "class"]:
            db.add(AnalysisFinding(
                snapshot_id=parsed_snapshot_uuid,
                type="DEAD_CODE",
                severity="INFO",
                description=f"Entity '{ent.name}' ({ent.type}) has no incoming calls in codebase.",
                confidence=0.85
            ))

    # C. Git Commit History & File Churn (gracefully empty on ZIP uploads)
    try:
        churn_info = collect_git_churn(workspace_dir)
        if churn_info.get("head_commit"):
            snap_obj = db.query(RepositorySnapshot).filter(RepositorySnapshot.id == parsed_snapshot_uuid).first()
            if snap_obj:
                snap_obj.commit_hash = churn_info["head_commit"]
        for c_item in churn_info.get("commits", []):
            gc = GitCommit(
                snapshot_id=parsed_snapshot_uuid,
                hash=str(c_item["hash"])[:64],
                author=c_item.get("author"),
                date=c_item.get("date"),
                message=c_item.get("message"),
            )
            db.add(gc)
            db.flush()
            for ch in c_item.get("changes", []):
                f_rec = file_records.get(ch["path"])
                if f_rec:
                    db.add(GitFileChange(
                        commit_id=gc.id,
                        file_id=f_rec.id,
                        status=ch.get("status", "MODIFIED"),
                        additions=ch.get("additions", 0),
                        deletions=ch.get("deletions", 0),
                    ))
    except Exception:
        # Never abort analysis completion if a git repo has shallow/corrupt commit metadata
        pass

    db.commit()
    
    # --- PHASE 4: INDEXING & COMPLETION ---
    job.current_stage = "COMPLETED"
    job.progress = "100%"
    job.status = "COMPLETED"
    db.commit()
