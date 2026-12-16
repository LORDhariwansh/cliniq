import pytest
from fastapi.testclient import TestClient
from app.main import app, seed_initial_data
from app.core.database import Base, engine


@pytest.fixture(scope="session", autouse=True)
def initialize_database():
    Base.metadata.create_all(bind=engine)
    seed_initial_data()
    yield


@pytest.fixture(scope="module")
def client():
    with TestClient(app) as c:
        yield c


@pytest.fixture(scope="module")
def auth_headers(client):
    login_res = client.post(
        "/api/v1/auth/login",
        json={"username": "admin", "password": "admin123"}
    )
    token = login_res.json()["token"]["access_token"]
    return {"Authorization": f"Bearer {token}"}

