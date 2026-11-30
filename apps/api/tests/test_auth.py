import pytest

def test_register_user(client):
    response = client.post(
        "/api/auth/register",
        json={"email": "test@example.com", "password": "password123"}
    )
    assert response.status_code == 200
    data = response.json()
    assert data["email"] == "test@example.com"
    assert "id" in data

def test_login_user(client):
    client.post(
        "/api/auth/register",
        json={"email": "test@example.com", "password": "password123"}
    )
    response = client.post(
        "/api/auth/login",
        data={"username": "test@example.com", "password": "password123"}
    )
    assert response.status_code == 200
    data = response.json()
    assert "access_token" in data
    assert data["token_type"] == "bearer"

def test_read_users_me(client):
    client.post(
        "/api/auth/register",
        json={"email": "test@example.com", "password": "password123"}
    )
    login_response = client.post(
        "/api/auth/login",
        data={"username": "test@example.com", "password": "password123"}
    )
    token = login_response.json()["access_token"]
    
    response = client.get(
        "/api/auth/me",
        headers={"Authorization": f"Bearer {token}"}
    )
    assert response.status_code == 200
    data = response.json()
    assert data["email"] == "test@example.com"


def test_case_insensitive_email_normalization(client):
    reg = client.post(
        "/api/auth/register",
        json={"email": "Alice.Dev@Example.COM", "password": "password123"},
    )
    assert reg.status_code == 200
    assert reg.json()["email"] == "alice.dev@example.com"

    dup = client.post(
        "/api/auth/register",
        json={"email": "alice.dev@example.com", "password": "password123"},
    )
    assert dup.status_code == 400

    login = client.post(
        "/api/auth/login",
        data={"username": "ALICE.DEV@example.com", "password": "password123"},
    )
    assert login.status_code == 200
    assert "access_token" in login.json()


def test_password_length_boundaries_rejected(client):
    short = client.post(
        "/api/auth/register",
        json={"email": "short@example.com", "password": "123"},
    )
    assert short.status_code == 422

    too_long = client.post(
        "/api/auth/register",
        json={"email": "long@example.com", "password": "é" * 50},  # 100 UTF-8 bytes > 72
    )
    assert too_long.status_code == 422


def test_malformed_jwt_sub_returns_401(client):
    from apps.api.core.security import create_access_token

    bad_token = create_access_token(subject="not-a-valid-uuid")
    resp = client.get(
        "/api/auth/me",
        headers={"Authorization": f"Bearer {bad_token}"},
    )
    assert resp.status_code == 401
