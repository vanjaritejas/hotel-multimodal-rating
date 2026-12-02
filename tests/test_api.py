import io

from PIL import Image


def _jpeg(color):
    buf = io.BytesIO()
    Image.new("RGB", (120, 80), color).save(buf, "JPEG")
    buf.seek(0)
    return buf


def test_health(client):
    r = client.get("/api/health").json()
    assert r["status"] == "ok" and r["hotels"] == 2 and r["vision"] == "basic"


def test_list_filter_sort(client):
    r = client.get("/api/hotels", params={"city": "Paris", "sort": "risk"}).json()
    assert [h["name"] for h in r["hotels"]] == ["Bad Hotel"]
    assert r["cities"] == ["Amsterdam", "Paris"]
    assert client.get("/api/hotels", params={"sort": "nope"}).status_code == 422


def test_hotel_detail_and_reviews(client):
    hid = client.get("/api/hotels", params={"q": "bad"}).json()["hotels"][0]["id"]
    h = client.get(f"/api/hotels/{hid}").json()
    a = h["analysis"]
    assert {s["key"] for s in a["signals"]} >= {"score_drift", "serious_issues"}
    assert a["summary"]["source"] == "template" and a["summary"]["text"]
    r = client.get(f"/api/hotels/{hid}/reviews", params={"aspect": "cleanliness", "kind": "complaints"}).json()
    assert r["total"] > 0 and all("cleanliness" in x["complaints"] for x in r["reviews"])
    assert client.get("/api/hotels/9999").status_code == 404


def test_photo_upload_and_delete(client):
    hid = client.get("/api/hotels").json()["hotels"][0]["id"]
    client.post(f"/api/hotels/{hid}/photos", data={"role": "listing"},
                files=[("files", ("l.jpg", _jpeg((250, 230, 200)), "image/jpeg"))])
    r = client.post(f"/api/hotels/{hid}/photos", data={"role": "guest"},
                    files=[("files", ("g.jpg", _jpeg((60, 60, 60)), "image/jpeg"))])
    assert r.status_code == 200
    assert any(s["key"] == "photo_mismatch" for s in r.json()["signals"])
    photos = client.get(f"/api/hotels/{hid}").json()["photos"]
    assert len(photos) == 2 and client.get(photos[0]["url"]).status_code == 200
    for p in photos:
        assert client.delete(f"/api/photos/{p['id']}").status_code == 200
    assert client.get(f"/api/hotels/{hid}").json()["photos"] == []


def test_upload_rejects_non_images(client):
    hid = client.get("/api/hotels").json()["hotels"][0]["id"]
    r = client.post(f"/api/hotels/{hid}/photos", data={"role": "guest"},
                    files=[("files", ("x.jpg", io.BytesIO(b"not an image"), "image/jpeg"))])
    assert r.status_code == 415
    r = client.post(f"/api/hotels/{hid}/photos", data={"role": "hacker"},
                    files=[("files", ("x.jpg", _jpeg((1, 2, 3)), "image/jpeg"))])
    assert r.status_code == 422


def test_adhoc_analyze(client):
    reviews = "Dirty bathroom with mould and stained sheets.\n\nRude staff and the room smelled bad."
    r = client.post("/api/analyze", data={"reviews": reviews, "listed_score": "9.5"}).json()
    assert r["grade"]["letter"] in {"C", "D"}
    assert any(s["key"] == "score_vs_text" and s["status"] == "bad" for s in r["signals"])
    assert client.post("/api/analyze", data={"reviews": "   "}).status_code == 422


def test_model_card(client):
    m = client.get("/api/model").json()
    assert "overall" in m["targets"] and m["n_test"] > 0
