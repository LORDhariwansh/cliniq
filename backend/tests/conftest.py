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
