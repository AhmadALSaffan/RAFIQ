"""A new key for an agent whose old one expired: tried first, saved only if it works."""

import httpx
import pytest
from httpx import ASGITransport

from rafiq_agent.config import AUTH_TOKEN
from rafiq_agent.llm.discovery import VerifyResult
from rafiq_agent.main import app
from rafiq_agent.storage.db import SessionLocal, init_db
from rafiq_agent.storage.models import LlmModel
from rafiq_agent.storage.secrets import get_api_key, store_api_key


@pytest.mark.asyncio
async def test_a_new_key_replaces_the_old_one_only_if_it_works(monkeypatch):
    async def verify(provider, model_id, api_key, base_url=None, options=None):
        ok = api_key == "good-key"
        return VerifyResult(ok, 5, True if ok else None, None if ok else "expired", None if ok else "bad_key")

    monkeypatch.setattr("rafiq_agent.api.models.verify_model", verify)
    await init_db()
    ref = store_api_key("old-key")
    async with SessionLocal() as session:
        keyed = LlmModel(name="K", provider="openai", model_id="gpt", api_key_ref=ref, verify_ok=False, verify_kind="bad_key")
        account = LlmModel(name="A", provider="chatgpt", model_id="gpt", auth_method="oauth")
        session.add_all([keyed, account])
        await session.commit()
        ids = keyed.id, account.id

    headers = {"authorization": f"Bearer {AUTH_TOKEN}"}
    async with httpx.AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        refused = await client.put(f"/models/{ids[0]}/key", headers=headers, json={"api_key": "wrong"})
        assert refused.status_code == 400 and get_api_key(ref) == "old-key"

        saved = await client.put(f"/models/{ids[0]}/key", headers=headers, json={"api_key": " good-key "})
        assert saved.status_code == 200, saved.text
        assert saved.json()["verify_ok"] is True and saved.json()["verify_kind"] is None
        assert "good-key" not in saved.text and get_api_key(ref) == "good-key"

        assert (await client.put(f"/models/{ids[1]}/key", headers=headers, json={"api_key": "good-key"})).status_code == 400
        assert (await client.put("/models/nope/key", headers=headers, json={"api_key": "good-key"})).status_code == 404
