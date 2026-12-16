import uuid
import pytest
from app.core.config import settings


def test_list_users_as_admin(client):
    login_res = client.post(
        f"{settings.API_V1_STR}/auth/login",
        json={"username": "admin", "password": "admin123"}
    )
    token = login_res.json()["token"]["access_token"]

    users_res = client.get(
        f"{settings.API_V1_STR}/users",
        headers={"Authorization": f"Bearer {token}"}
    )
    assert users_res.status_code == 200
    users = users_res.json()
    assert len(users) >= 2
    usernames = [u["username"] for u in users]
    assert "admin" in usernames
    assert "reception" in usernames


def test_create_new_pharmacist_user(client):
    login_res = client.post(
        f"{settings.API_V1_STR}/auth/login",
        json={"username": "admin", "password": "admin123"}
    )
    token = login_res.json()["token"]["access_token"]

    unique_suffix = uuid.uuid4().hex[:6]
    test_username = f"pharma_{unique_suffix}"
    test_email = f"pharma_{unique_suffix}@ponytailclinic.com"

    new_user_data = {
        "username": test_username,
        "email": test_email,
        "full_name": "Anil Kumar (D.Pharm)",
        "phone": "+91 98765 00001",
        "password": "pharmacyPass123",
        "roles": ["PHARMACIST"],
        "quick_pin": "5555"
    }

    create_res = client.post(
        f"{settings.API_V1_STR}/users",
        json=new_user_data,
        headers={"Authorization": f"Bearer {token}"}
    )
    assert create_res.status_code == 200
    created = create_res.json()
    assert created["username"] == test_username
    assert "PHARMACIST" in created["roles"]

    # Now verify the newly created pharmacist can login
    pharma_login = client.post(
        f"{settings.API_V1_STR}/auth/login",
        json={"username": test_username, "password": "pharmacyPass123"}
    )
    assert pharma_login.status_code == 200
    assert pharma_login.json()["user"]["username"] == test_username


def test_list_doctors_and_rooms(client):
    login_res = client.post(
        f"{settings.API_V1_STR}/auth/login",
        json={"username": "admin", "password": "admin123"}
    )
    token = login_res.json()["token"]["access_token"]

    # Doctors
    doc_res = client.get(
        f"{settings.API_V1_STR}/clinic/doctors",
        headers={"Authorization": f"Bearer {token}"}
    )
    assert doc_res.status_code == 200
    doctors = doc_res.json()
    assert len(doctors) >= 1
    assert "Dr. Sarah Jenkins" in doctors[0]["full_name"]

    # Rooms
    rooms_res = client.get(
        f"{settings.API_V1_STR}/clinic/rooms",
        headers={"Authorization": f"Bearer {token}"}
    )
    assert rooms_res.status_code == 200
    rooms = rooms_res.json()
    assert len(rooms) >= 3
