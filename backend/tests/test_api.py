"""End-to-end API tests against a freshly seeded database."""
import io

import pytest
from fastapi.testclient import TestClient

from app.corpus.templates import make
from app.main import app


@pytest.fixture(scope="module")
def client():
    with TestClient(app) as c:
        yield c


def test_health_and_meta(client):
    h = client.get("/api/health").json()
    assert h["status"] == "ok" and h["audit_chain"] is True
    m = client.get("/api/meta").json()
    assert m["app"] == "SIG-CR" and len(m["faults"]) >= 6


def test_overview_and_lists(client):
    o = client.get("/api/overview").json()
    assert o["kpis"]["negotiations"] == 5 and o["kpis"]["chain_valid"]
    assert len(client.get("/api/negotiations").json()) == 5
    assert client.get("/api/review").json()["items"]
    assert client.get("/api/documents").json()
    assert client.get("/api/audit/verify").json()["valid"]


def test_workspace_endpoints(client):
    n = client.get("/api/negotiations/NEG-1041").json()
    assert n["current"]["doc"]["clauses"] and n["chain"]["valid"]
    assert client.get("/api/negotiations/NEG-1041/versions").json()["items"]
    assert client.get("/api/negotiations/NEG-1041/compare?a=1&b=2").json()["hunks"]
    assert client.get("/api/negotiations/NEG-1041/memory?q=payment term").json()["retrieval"]
    ctx = client.get("/api/negotiations/NEG-1041/context?budget=600").json()
    assert ctx["pinned"]["facts"] and "sig_pinned" in ctx["policies"]
    assert client.get("/api/negotiations/NEG-1041/runs").json()
    assert client.get("/api/negotiations/NEG-1041/clauses/c8.1/history").json()


def test_full_round_trip(client):
    r = client.post("/api/negotiations", json={"contract_type": "msa", "counterparty": "Saltmarsh Software Inc.", "with_template": True}).json()
    code = r["code"]
    assert r["version"] == 1
    run = client.post(f"/api/negotiations/{code}/runs", json={"faults": ["amount", "drift"], "seed": 4}).json()
    assert run["metrics"]["blocked"] >= 1 and run["metrics"]["flagged"] >= 1
    pending = [i for i in run["items"] if i["status"] == "pending"]
    assert client.post(f"/api/items/{pending[0]['id']}/decision", json={"action": "reject", "note": "drift"}).status_code == 200
    blocked = [i for i in run["items"] if i["status"] == "blocked"][0]
    assert client.post(f"/api/items/{blocked['id']}/decision", json={"action": "approve", "note": ""}).status_code == 400
    # outbound: a leak is blocked, a clean package is sent
    leak = client.post(f"/api/negotiations/{code}/outbound", json={"body": "We could accept nine (9) months.", "send": True}).json()
    assert leak["status"] == "blocked"
    draft = client.get(f"/api/negotiations/{code}/outbound").json()["draft"]
    assert client.post(f"/api/negotiations/{code}/outbound", json={"body": draft, "send": True}).json()["status"] == "sent"
    # counterparty returns the draft with the payment term changed
    cur = client.get(f"/api/negotiations/{code}").json()["current"]
    from app.sig.segment import render

    text = render(cur["doc"]).replace("forty-five (45) days of receipt", "twenty (20) days of receipt")
    up = client.post(f"/api/negotiations/{code}/documents", files={"file": ("v2.txt", io.BytesIO(text.encode()), "text/plain")},
                     data={"channel": "portal"}).json()
    assert up["outcome"] == "inbound"
    mem = client.get(f"/api/negotiations/{code}/memory").json()["items"]
    assert any(m["kind"] == "settled_term" for m in mem)
    # rollback to the baseline restores it exactly
    rb = client.post(f"/api/negotiations/{code}/rollback", json={"seq": 1, "reason": "test rollback"}).json()
    v1 = client.get(f"/api/negotiations/{code}/versions/1").json()
    assert rb["content_hash"] == v1["content_hash"]
    assert client.get(f"/api/negotiations/{code}/export/docx").status_code == 200
    assert client.get(f"/api/negotiations/{code}/export/audit").headers["content-type"] == "application/zip"
    assert client.get("/api/audit/verify").json()["valid"]


def test_quarantine_on_conversion_fault(client):
    files = {"file": ("bad.txt", io.BytesIO(make("nda").encode()), "text/plain")}
    up = client.post("/api/negotiations/NEG-1045/documents", files=files, data={"fault": "number", "channel": "upload"}).json()
    assert up["outcome"] == "quarantined"


def test_evaluation_and_settings(client):
    ev = client.post("/api/evaluation/run", json={"kinds": ["exp1", "leak"], "trials": 20}).json()
    assert ev["latest"]["exp1"]["results"]["configs"]["sig"]["detection_recall"] is not None
    s = client.put("/api/settings", json={"confidence_threshold": 0.9}).json()
    assert s["values"]["confidence_threshold"] == 0.9
    pb = client.get("/api/playbook").json()
    assert client.put(f"/api/playbook/rules/{pb['rules'][0]['id']}", json={"enabled": False}).json()["enabled"] is False
