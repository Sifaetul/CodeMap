"""Idempotent built-in sample repository seeder for the Live Interactive Demo."""
from datetime import datetime, timedelta, timezone
import threading
import uuid
from typing import Dict

from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from packages.shared.models import (
    AnalysisFinding,
    AnalysisJob,
    ApiEndpoint,
    CallRelationship,
    CodeEntity,
    DatabaseEntity,
    DatabaseReference,
    Dependency,
    GitCommit,
    GitFileChange,
    Project,
    Repository,
    RepositorySnapshot,
    TestEntity,
    TestReference,
    User,
)
from packages.shared.models.code_entity import File, FunctionEntity, ClassEntity, Module

DEMO_SHARE_TOKEN = "demo-codeatlas-commerce"
DEMO_USER_EMAIL = "demo@codeatlas.dev"
_DEMO_SEED_LOCK = threading.Lock()

DEMO_FILES: Dict[str, str] = {
    "app/api/orders.py": '''from fastapi import APIRouter, Depends
from app.services.auth_service import require_auth
from app.services.order_service import create_order, list_orders_for_user

router = APIRouter()

@router.get("/api/orders")
def get_orders(limit: int = 20, user=Depends(require_auth)):
    return list_orders_for_user(user_id=user["id"], limit=limit)

@router.post("/api/orders")
def post_create_order(amount_cents: int, currency: str = "USD", user=Depends(require_auth)):
    return create_order(user_id=user["id"], amount_cents=amount_cents, currency=currency)
''',
    "app/api/auth.py": '''from fastapi import APIRouter
from app.services.auth_service import authenticate_user, issue_token_pair

router = APIRouter()

@router.post("/api/login")
def post_login(email: str, password: str):
    return authenticate_user(email=email, password=password)

@router.post("/api/refresh")
def post_refresh(refresh_token: str):
    return issue_token_pair(refresh_token)
''',
    "app/services/auth_service.py": '''from app.utils.token_helper import verify_token, sign_token
from app.models.user import Account

def require_auth(bearer_token: str):
    claims = verify_token(bearer_token)
    if not claims:
        raise PermissionError("Invalid bearer token")
    return {"id": claims["sub"], "role": claims.get("role", "member")}

def authenticate_user(email: str, password: str):
    account = Account.find_by_email(email)
    if not account or not password:
        raise ValueError("Invalid credentials")
    return issue_token_pair(account.id)

def issue_token_pair(subject_id: str):
    return {"access_token": sign_token(subject_id), "token_type": "bearer"}
''',
    "app/services/order_service.py": '''from app.services.payment_service import charge_payment
from app.models.order import Order
from app.models.user import AuditEntry

def calculate_order_total(amount_cents: int, discount_pct: int = 0) -> int:
    if discount_pct <= 0:
        return amount_cents
    return max(0, int(amount_cents * (100 - discount_pct) / 100))

def list_orders_for_user(user_id: str, limit: int = 20):
    return Order.query_recent(user_id=user_id, limit=limit)

def create_order(user_id: str, amount_cents: int, currency: str = "USD"):
    final_amount = calculate_order_total(amount_cents, discount_pct=10)
    tx = charge_payment(user_id=user_id, amount_cents=final_amount, currency=currency)
    order = Order.create_record(user_id=user_id, amount_cents=final_amount, tx_id=tx["id"])
    AuditEntry.write(action="ORDER_CREATED", actor_id=user_id, target_id=order["id"])
    return order
''',
    "app/services/payment_service.py": '''from app.models.order import PaymentTransaction

def verify_payment_signature(payload: str, signature: str) -> bool:
    return bool(payload and signature and signature.startswith("sig_"))

def charge_payment(user_id: str, amount_cents: int, currency: str = "USD"):
    if amount_cents <= 0:
        raise ValueError("Amount must be positive")
    ok = verify_payment_signature(f"{user_id}:{amount_cents}", "sig_verified")
    if not ok:
        raise RuntimeError("Gateway signature check failed")
    return PaymentTransaction.record(user_id=user_id, amount_cents=amount_cents, currency=currency)
''',
    "app/models/order.py": '''class Order:
    __tablename__ = "orders"

    @classmethod
    def query_recent(cls, user_id: str, limit: int = 20):
        return [{"id": "ord_101", "user_id": user_id, "limit": limit}]

    @classmethod
    def create_record(cls, user_id: str, amount_cents: int, tx_id: str):
        return {"id": "ord_102", "user_id": user_id, "amount_cents": amount_cents, "tx_id": tx_id}

class PaymentTransaction:
    __tablename__ = "payment_transactions"

    @classmethod
    def record(cls, user_id: str, amount_cents: int, currency: str):
        return {"id": "tx_900", "user_id": user_id, "amount_cents": amount_cents, "currency": currency}
''',
    "app/models/user.py": '''class Account:
    __tablename__ = "accounts"

    @classmethod
    def find_by_email(cls, email: str):
        return type("AccountRow", (), {"id": "usr_1", "email": email})()

class AuditEntry:
    __tablename__ = "audit_entries"

    @classmethod
    def write(cls, action: str, actor_id: str, target_id: str):
        return {"action": action, "actor_id": actor_id, "target_id": target_id}
''',
    "app/utils/token_helper.py": '''def verify_token(token: str):
    if not token or not token.startswith("tok_"):
        return None
    return {"sub": "usr_1", "role": "member"}

def sign_token(subject_id: str) -> str:
    return f"tok_{subject_id}"

def legacy_unused_formatter(value: str) -> str:
    """Deprecated helper left behind from v1 — safe candidate for removal."""
    return value.strip().lower()
''',
    "tests/test_orders.py": '''from app.services.order_service import create_order
from app.services.auth_service import authenticate_user

def test_create_order_flow():
    order = create_order(user_id="usr_1", amount_cents=2500)
    assert order["id"] == "ord_102"

def test_login_flow():
    tokens = authenticate_user("alice@example.com", "secret")
    assert tokens["token_type"] == "bearer"
''',
}


def _ensure_demo_git_commits(db: Session, snapshot_id: uuid.UUID, file_rows: Dict[str, File] | None = None) -> None:
    """Idempotently backfill demo GitCommit / GitFileChange records if missing on an older DB."""
    if db.query(GitCommit).filter(GitCommit.snapshot_id == snapshot_id).count() > 0:
        return
    if file_rows is None:
        files = db.query(File).filter(File.snapshot_id == snapshot_id).all()
        file_rows = {f.path: f for f in files}
    now_ts = datetime.now(timezone.utc)
    demo_commits = [
        ("c1001", "Maya Lin", 1, "Add payment discount tier validation", [("app/services/order_service.py", 24, 6), ("app/services/payment_service.py", 12, 3)]),
        ("c1002", "Rafiq Ahmed", 3, "Enforce bearer auth dependency on order routes", [("app/api/orders.py", 18, 4), ("app/services/auth_service.py", 15, 2)]),
        ("c1003", "Maya Lin", 6, "Handle edge cases in calculate_order_total", [("app/services/order_service.py", 14, 9), ("tests/test_orders.py", 10, 2)]),
        ("c1004", "Alex Rivera", 9, "Write AuditEntry on order creation", [("app/services/order_service.py", 19, 3), ("app/models/order.py", 8, 1)]),
        ("c1005", "Rafiq Ahmed", 12, "Initial commerce API & token helper", [("app/api/orders.py", 15, 0), ("app/utils/token_helper.py", 12, 0)]),
    ]
    for c_hash, author, days_ago, msg, changes in demo_commits:
        gc = GitCommit(
            snapshot_id=snapshot_id,
            hash=c_hash,
            author=author,
            date=now_ts - timedelta(days=days_ago),
            message=msg,
        )
        db.add(gc)
        db.flush()
        for rel_p, add_n, del_n in changes:
            f_obj = file_rows.get(rel_p)
            if f_obj:
                db.add(GitFileChange(
                    commit_id=gc.id,
                    file_id=f_obj.id,
                    status="MODIFIED",
                    additions=add_n,
                    deletions=del_n,
                ))
    db.commit()


def _find_ready_demo_project(db: Session) -> Project | None:
    existing = (
        db.query(Project)
        .filter(Project.share_token == DEMO_SHARE_TOKEN, Project.is_public.is_(True))
        .first()
    )
    if not existing:
        return None
    snap = (
        db.query(RepositorySnapshot)
        .join(Repository, RepositorySnapshot.repository_id == Repository.id)
        .join(AnalysisJob, AnalysisJob.snapshot_id == RepositorySnapshot.id)
        .filter(Repository.project_id == existing.id, AnalysisJob.status == "COMPLETED")
        .first()
    )
    if snap:
        _ensure_demo_git_commits(db, snap.id)
        return existing
    return None


def ensure_demo_project(db: Session) -> Project:
    """Return the persistent interactive demo project, seeding it safely under concurrency."""
    ready = _find_ready_demo_project(db)
    if ready:
        return ready

    with _DEMO_SEED_LOCK:
        ready = _find_ready_demo_project(db)
        if ready:
            return ready
        try:
            return _seed_demo_project_unlocked(db)
        except IntegrityError:
            db.rollback()
            ready_after = _find_ready_demo_project(db)
            if ready_after:
                return ready_after
            raise


def _seed_demo_project_unlocked(db: Session) -> Project:
    existing = (
        db.query(Project)
        .filter(Project.share_token == DEMO_SHARE_TOKEN, Project.is_public.is_(True))
        .first()
    )
    demo_user = db.query(User).filter(User.email == DEMO_USER_EMAIL).first()
    if not demo_user:
        demo_user = User(
            email=DEMO_USER_EMAIL,
            hashed_password="!disabled-demo-account!",
            is_active=False,
        )
        db.add(demo_user)
        db.commit()
        db.refresh(demo_user)

    if not existing:
        existing = Project(
            user_id=demo_user.id,
            name="CodeAtlas Commerce Engine (Demo)",
            description="Interactive sandbox with REST endpoints, Auth, Orders, Payments, DB models, Tests, and dead code.",
            is_public=True,
            share_token=DEMO_SHARE_TOKEN,
        )
        db.add(existing)
        db.commit()
        db.refresh(existing)

    repo = Repository(
        project_id=existing.id,
        url="https://github.com/Sifaetul/CodeMap",
        source_type="github",
    )
    db.add(repo)
    db.flush()

    snapshot = RepositorySnapshot(repository_id=repo.id, commit_hash="demo-v1")
    db.add(snapshot)
    db.flush()

    now_ts = datetime.now(timezone.utc)
    job = AnalysisJob(
        snapshot_id=snapshot.id,
        status="COMPLETED",
        current_stage="COMPLETED",
        progress="100%",
        started_at=now_ts,
        completed_at=now_ts,
    )
    db.add(job)

    file_rows: Dict[str, File] = {}
    mod_rows: Dict[str, Module] = {}
    for rel_path, content in DEMO_FILES.items():
        f = File(
            snapshot_id=snapshot.id,
            path=rel_path,
            language="python",
            size_bytes=len(content.encode("utf-8")),
            line_count=content.count("\n") + 1,
            is_test=rel_path.startswith("tests/"),
            is_generated=False,
            is_binary=False,
            content=content,
        )
        db.add(f)
        db.flush()
        file_rows[rel_path] = f

        mod_name = rel_path[:-3].replace("/", ".")
        mod_ce = CodeEntity(
            snapshot_id=snapshot.id,
            file_id=f.id,
            name=mod_name,
            type="module",
            start_line=1,
            end_line=f.line_count,
        )
        db.add(mod_ce)
        db.flush()
        db.add(Module(id=mod_ce.id))
        mod_rows[rel_path] = mod_ce

    def add_fn(path: str, name: str, start: int, end: int) -> CodeEntity:
        fn_ce = CodeEntity(
            snapshot_id=snapshot.id,
            file_id=file_rows[path].id,
            name=name,
            type="function",
            start_line=start,
            end_line=end,
        )
        db.add(fn_ce)
        db.flush()
        db.add(FunctionEntity(id=fn_ce.id, is_async=False))
        return fn_ce

    def add_cls(path: str, name: str, start: int, end: int) -> CodeEntity:
        cls_ce = CodeEntity(
            snapshot_id=snapshot.id,
            file_id=file_rows[path].id,
            name=name,
            type="class",
            start_line=start,
            end_line=end,
        )
        db.add(cls_ce)
        db.flush()
        db.add(ClassEntity(id=cls_ce.id))
        return cls_ce

    # Code entities across API, Service, Model, Utils, and Tests
    get_orders = add_fn("app/api/orders.py", "get_orders", 7, 9)
    post_create_order = add_fn("app/api/orders.py", "post_create_order", 11, 13)

    post_login = add_fn("app/api/auth.py", "post_login", 6, 8)
    post_refresh = add_fn("app/api/auth.py", "post_refresh", 10, 12)

    require_auth = add_fn("app/services/auth_service.py", "require_auth", 4, 8)
    authenticate_user = add_fn("app/services/auth_service.py", "authenticate_user", 10, 14)
    issue_token_pair = add_fn("app/services/auth_service.py", "issue_token_pair", 16, 17)

    calculate_order_total = add_fn("app/services/order_service.py", "calculate_order_total", 5, 8)
    list_orders_for_user = add_fn("app/services/order_service.py", "list_orders_for_user", 10, 11)
    create_order = add_fn("app/services/order_service.py", "create_order", 13, 18)

    verify_payment_sig = add_fn("app/services/payment_service.py", "verify_payment_signature", 3, 4)
    charge_payment = add_fn("app/services/payment_service.py", "charge_payment", 6, 12)

    order_cls = add_cls("app/models/order.py", "Order", 1, 10)
    payment_tx_cls = add_cls("app/models/order.py", "PaymentTransaction", 12, 17)
    account_cls = add_cls("app/models/user.py", "Account", 1, 6)
    audit_cls = add_cls("app/models/user.py", "AuditEntry", 8, 13)

    verify_token = add_fn("app/utils/token_helper.py", "verify_token", 1, 4)
    sign_token = add_fn("app/utils/token_helper.py", "sign_token", 6, 7)
    add_fn("app/utils/token_helper.py", "legacy_unused_formatter", 9, 11)

    test_create_order_fn = add_fn("tests/test_orders.py", "test_create_order_flow", 4, 6)
    test_login_fn = add_fn("tests/test_orders.py", "test_login_flow", 8, 10)

    # Call edges (caller -> callee, line_number)
    call_links = [
        (get_orders, require_auth, 8),
        (get_orders, list_orders_for_user, 9),
        (post_create_order, require_auth, 12),
        (post_create_order, create_order, 13),
        (post_login, authenticate_user, 8),
        (post_refresh, issue_token_pair, 12),
        (require_auth, verify_token, 5),
        (authenticate_user, issue_token_pair, 14),
        (issue_token_pair, sign_token, 17),
        (create_order, calculate_order_total, 14),
        (create_order, charge_payment, 15),
        (charge_payment, verify_payment_sig, 9),
        (authenticate_user, account_cls, 11),
        (list_orders_for_user, order_cls, 11),
        (create_order, order_cls, 16),
        (create_order, audit_cls, 17),
        (charge_payment, payment_tx_cls, 12),
        (test_create_order_fn, create_order, 5),
        (test_login_fn, authenticate_user, 9),
    ]
    for caller, callee, ln in call_links:
        db.add(CallRelationship(
            snapshot_id=snapshot.id,
            caller_id=caller.id,
            callee_id=callee.id,
            resolution_status="RESOLVED",
            line_number=ln,
        ))

    # Module import dependencies
    import_links = [
        ("app/api/orders.py", "app/services/auth_service.py"),
        ("app/api/orders.py", "app/services/order_service.py"),
        ("app/api/auth.py", "app/services/auth_service.py"),
        ("app/services/auth_service.py", "app/utils/token_helper.py"),
        ("app/services/auth_service.py", "app/models/user.py"),
        ("app/services/order_service.py", "app/services/payment_service.py"),
        ("app/services/order_service.py", "app/models/order.py"),
        ("app/services/order_service.py", "app/models/user.py"),
        ("app/services/payment_service.py", "app/models/order.py"),
        ("tests/test_orders.py", "app/services/order_service.py"),
        ("tests/test_orders.py", "app/services/auth_service.py"),
    ]
    for src_path, tgt_path in import_links:
        db.add(Dependency(
            snapshot_id=snapshot.id,
            source_id=mod_rows[src_path].id,
            target_id=mod_rows[tgt_path].id,
            type="IMPORT",
        ))

    # API Endpoints
    for ent, method, route in [
        (get_orders, "GET", "/api/orders"),
        (post_create_order, "POST", "/api/orders"),
        (post_login, "POST", "/api/login"),
        (post_refresh, "POST", "/api/refresh"),
    ]:
        db.add(ApiEndpoint(
            snapshot_id=snapshot.id,
            entity_id=ent.id,
            method=method,
            route=route,
            framework="fastapi",
            confidence=1.0,
        ))

    # Database Entities & References
    db_models = [
        (order_cls, "Order", "model"),
        (payment_tx_cls, "PaymentTransaction", "model"),
        (account_cls, "Account", "model"),
        (audit_cls, "AuditEntry", "model"),
    ]
    db_ent_by_name = {}
    for cls_ent, name, kind in db_models:
        de = DatabaseEntity(snapshot_id=snapshot.id, entity_id=cls_ent.id, name=name, type=kind)
        db.add(de)
        db.flush()
        db_ent_by_name[name] = de

    db_refs = [
        (authenticate_user, "READ"),
        (list_orders_for_user, "READ"),
        (create_order, "WRITE"),
        (charge_payment, "WRITE"),
    ]
    for ent, op in db_refs:
        db.add(DatabaseReference(
            snapshot_id=snapshot.id,
            entity_id=ent.id,
            operation=op,
        ))

    # Tests & Findings
    t1 = TestEntity(snapshot_id=snapshot.id, entity_id=test_create_order_fn.id)
    t2 = TestEntity(snapshot_id=snapshot.id, entity_id=test_login_fn.id)
    db.add_all([t1, t2])
    db.flush()
    db.add_all([
        TestReference(snapshot_id=snapshot.id, test_id=t1.id, target_entity_id=create_order.id),
        TestReference(snapshot_id=snapshot.id, test_id=t2.id, target_entity_id=authenticate_user.id),
        AnalysisFinding(
            snapshot_id=snapshot.id,
            type="DEAD_CODE",
            severity="INFO",
            description="Entity 'legacy_unused_formatter' (function) has no incoming calls in codebase.",
            confidence=0.95,
        ),
    ])

    db.flush()
    _ensure_demo_git_commits(db, snapshot.id, file_rows=file_rows)
    return existing
