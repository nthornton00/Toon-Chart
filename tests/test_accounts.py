import pytest
from fastapi.testclient import TestClient

from app import accounts, db
from app.main import app

client = TestClient(app)


@pytest.fixture(autouse=True)
def empty_database():
    db.Base.metadata.drop_all(db.engine)
    db.create_tables()
    accounts._failures.clear()


def sign_up(email="me@example.com", password="correct-horse"):
    response = client.post("/api/register", json={"email": email, "password": password})
    assert response.status_code == 201
    return {"Authorization": f"Bearer {response.json()['token']}"}


def test_saved_data_is_there_from_another_device():
    first = sign_up()
    data = {"settings": {"lists": [{"name": "Favorites", "coins": ["BTCUSDT"]}]}}
    assert client.put("/api/me/data", json={"revision": 0, "data": data}, headers=first).status_code == 200

    login = client.post("/api/login", json={"email": "ME@example.com", "password": "correct-horse"})
    second = {"Authorization": f"Bearer {login.json()['token']}"}
    assert client.get("/api/me/data", headers=second).json() == {"revision": 1, "data": data}


def test_stale_save_is_refused():
    me = sign_up()
    client.put("/api/me/data", json={"revision": 0, "data": {"a": 1}}, headers=me)
    stale = client.put("/api/me/data", json={"revision": 0, "data": {"a": 2}}, headers=me)
    assert stale.status_code == 409
    assert client.get("/api/me/data", headers=me).json()["data"] == {"a": 1}


def test_users_only_see_their_own_data():
    mine, theirs = sign_up(), sign_up("other@example.com")
    client.put("/api/me/data", json={"revision": 0, "data": {"secret": 1}}, headers=mine)
    assert client.get("/api/me/data", headers=theirs).json()["data"] == {}


def test_rejects_bad_sign_ins():
    sign_up()
    assert client.get("/api/me/data").status_code == 401
    assert client.get("/api/me/data", headers={"Authorization": "Bearer nope"}).status_code == 401
    assert client.post("/api/register", json={"email": "me@example.com", "password": "another-one"}).status_code == 409
    assert client.post("/api/register", json={"email": "a@b.co", "password": "short"}).status_code == 422
    wrong = {"email": "me@example.com", "password": "wrong-password"}
    codes = [client.post("/api/login", json=wrong).status_code for _ in range(11)]
    assert codes == [401] * 10 + [429]


def test_password_is_hashed():
    sign_up()
    with db.Session() as session:
        assert session.query(db.User).one().password_hash.startswith("$2")
