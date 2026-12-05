from fastapi import APIRouter, Depends, HTTPException, status, Request, Query
from sqlalchemy import func
from sqlalchemy.orm import Session
from fastapi.security import OAuth2PasswordRequestForm
from datetime import timedelta
import os
import urllib.parse
import httpx
from pydantic import BaseModel

from packages.shared.models import User
from apps.api.schemas.user import UserCreate, UserResponse, Token
from apps.api.core.deps import get_db, get_current_user
from apps.api.core.security import get_password_hash, verify_password, create_access_token, ACCESS_TOKEN_EXPIRE_MINUTES
from slowapi import Limiter
from slowapi.util import get_remote_address

router = APIRouter()
limiter = Limiter(key_func=get_remote_address)

@router.post("/register", response_model=UserResponse)
@limiter.limit("5/minute")
def register(request: Request, user_in: UserCreate, db: Session = Depends(get_db)):
    normalized_email = user_in.email.strip().lower()
    user = db.query(User).filter(func.lower(User.email) == normalized_email).first()
    if user:
        raise HTTPException(
            status_code=400,
            detail="The user with this email already exists in the system.",
        )
    user = User(
        email=normalized_email,
        hashed_password=get_password_hash(user_in.password),
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    return user

@router.post("/login", response_model=Token)
@limiter.limit("10/minute")
def login(request: Request, db: Session = Depends(get_db), form_data: OAuth2PasswordRequestForm = Depends()):
    normalized_email = form_data.username.strip().lower()
    user = db.query(User).filter(func.lower(User.email) == normalized_email).first()
    if not user or not verify_password(form_data.password, user.hashed_password):
        raise HTTPException(status_code=400, detail="Incorrect email or password")
    elif not user.is_active:
        raise HTTPException(status_code=400, detail="Inactive user")
    
    access_token_expires = timedelta(minutes=ACCESS_TOKEN_EXPIRE_MINUTES)
    access_token = create_access_token(
        subject=user.id, expires_delta=access_token_expires
    )
    return {"access_token": access_token, "token_type": "bearer"}

@router.get("/me", response_model=UserResponse)
def read_current_user(current_user: User = Depends(get_current_user)):
    return current_user


class GithubExchangeRequest(BaseModel):
    code: str
    redirect_uri: str | None = None


@router.get("/github/status")
def github_auth_status():
    """Report whether GitHub OAuth App credentials are configured alongside PAT support."""
    client_id = (os.getenv("GITHUB_CLIENT_ID") or "").strip()
    client_secret = (os.getenv("GITHUB_CLIENT_SECRET") or "").strip()
    return {
        "oauth_configured": bool(client_id and client_secret),
        "supports_pat": True,
    }


@router.get("/github/url")
def github_oauth_authorize_url(
    redirect_uri: str | None = Query(default=None),
    current_user: User = Depends(get_current_user),
):
    """Build GitHub OAuth consent URL with repo scope for private repository access."""
    client_id = (os.getenv("GITHUB_CLIENT_ID") or "").strip()
    if not client_id:
        return {
            "oauth_configured": False,
            "authorize_url": None,
            "message": "GitHub OAuth App is not configured on this server; connect private repositories via Personal Access Token instead.",
        }
    params = {
        "client_id": client_id,
        "scope": "repo read:user",
    }
    if redirect_uri:
        params["redirect_uri"] = redirect_uri
    url = "https://github.com/login/oauth/authorize?" + urllib.parse.urlencode(params)
    return {"oauth_configured": True, "authorize_url": url}


@router.post("/github/exchange")
def github_oauth_exchange(
    payload: GithubExchangeRequest,
    current_user: User = Depends(get_current_user),
):
    """Exchange a GitHub OAuth authorization code for a short-lived user access token."""
    client_id = (os.getenv("GITHUB_CLIENT_ID") or "").strip()
    client_secret = (os.getenv("GITHUB_CLIENT_SECRET") or "").strip()
    if not client_id or not client_secret:
        raise HTTPException(status_code=400, detail="GitHub OAuth App is not configured on this server")
    body = {
        "client_id": client_id,
        "client_secret": client_secret,
        "code": payload.code.strip(),
    }
    if payload.redirect_uri:
        body["redirect_uri"] = payload.redirect_uri
    try:
        with httpx.Client(timeout=15.0) as client:
            res = client.post(
                "https://github.com/login/oauth/access_token",
                json=body,
                headers={"Accept": "application/json"},
            )
        data = res.json()
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"GitHub OAuth exchange failed: {e}")
    if "access_token" not in data:
        raise HTTPException(status_code=400, detail=data.get("error_description") or "Invalid GitHub OAuth code")
    return {
        "access_token": data["access_token"],
        "token_type": data.get("token_type", "bearer"),
        "scope": data.get("scope", ""),
    }
