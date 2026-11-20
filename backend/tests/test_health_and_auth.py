import pytest
from app.core.config import settings


def test_root_endpoint(client):
    response = client.get("/")
    assert response.status_code == 200
    data = response.json()
    assert data["app"] == settings.PROJECT_NAME
    assert data["version"] == settings.VERSION
    assert data["mode"] == "Offline-First Windows Desktop"


def test_health_check_healthy(client):
    response = client.get(f"{settings.API_V1_STR}/health")
    assert response.status_code == 200
    data = response.json()
    assert data["status"] == "healthy"
    assert data["database"] == "connected"
    assert data["offline_ready"] is True
    assert "Ponytail" in data["clinic_name"]


def test_admin_login_success(client):
    response = client.post(
        f"{settings.API_V1_STR}/auth/login",
        json={"username": "admin", "password": "admin123"}
    )
    assert response.status_code == 200
    data = response.json()
    assert "token" in data
    assert "access_token" in data["token"]
    assert data["user"]["username"] == "admin"
    assert "ADMIN" in data["user"]["roles"]
    assert data["user"]["is_superuser"] is True


def test_login_invalid_password(client):
    response = client.post(
        f"{settings.API_V1_STR}/auth/login",
        json={"username": "admin", "password": "wrongpassword"}
    )
    assert response.status_code == 401
    assert "Incorrect username or password" in response.json()["detail"]


def test_quick_pin_login_flow(client):
    # 1. Login to get user id
    login_res = client.post(
        f"{settings.API_V1_STR}/auth/login",
        json={"username": "admin", "password": "admin123"}
    )
    user_id = login_res.json()["user"]["id"]

    # 2. Login with correct 4-digit PIN
    pin_res = client.post(
        f"{settings.API_V1_STR}/auth/quick-pin-login",
        json={"user_id": user_id, "pin": "1234"}
    )
    assert pin_res.status_code == 200
    assert pin_res.json()["user"]["username"] == "admin"


def test_get_current_user_profile(client):
    login_res = client.post(
        f"{settings.API_V1_STR}/auth/login",
        json={"username": "admin", "password": "admin123"}
    )
    token = login_res.json()["token"]["access_token"]

    me_res = client.get(
        f"{settings.API_V1_STR}/auth/me",
        headers={"Authorization": f"Bearer {token}"}
    )
    assert me_res.status_code == 200
    data = me_res.json()
    assert data["username"] == "admin"
    assert "ADMIN" in data["roles"]


def test_clinic_settings_retrieval(client):
    login_res = client.post(
        f"{settings.API_V1_STR}/auth/login",
        json={"username": "admin", "password": "admin123"}
    )
    token = login_res.json()["token"]["access_token"]

    clinic_res = client.get(
        f"{settings.API_V1_STR}/clinic",
        headers={"Authorization": f"Bearer {token}"}
    )
    assert clinic_res.status_code == 200
    clinic = clinic_res.json()
    assert clinic["code"] == "PONYTAIL-MAIN"
    assert clinic["settings"]["currency"] == "INR"
    assert clinic["settings"]["default_consultation_fee"] == 600.0
