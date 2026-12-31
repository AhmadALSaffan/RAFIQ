"""PDF and Word files in an agent's knowledge base (core/kb_reader.py), the smarter order
(core/rerank.py) and the test of its search (core/search_quality.py). No network."""

import asyncio
import json
import random
import re
import zipfile
from pathlib import Path

import httpx
import pytest
from httpx import ASGITransport

from rafiq_agent.config import AUTH_TOKEN
from rafiq_agent.core import agent_knowledge as kb
from rafiq_agent.core import embeddings, kb_reader, rerank, search_quality
from rafiq_agent.storage.db import SessionLocal, init_db
from rafiq_agent.storage.models import LlmModel
from rafiq_agent.tools.office import build_docx

AUTH = {"authorization": f"Bearer {AUTH_TOKEN}"}
ARABIC_PDF = Path(__file__).parent / "fixtures" / "arabic.pdf"


@pytest.fixture(autouse=True)
def words_only(monkeypatch):
    async def none(*_):
        return None

    monkeypatch.setattr(embeddings, "current", none)
    monkeypatch.setattr(rerank, "reader_id", none)
    if kb.db_path().exists():
        kb.db_path().unlink()
    kb._jobs.clear()
    search_quality._running.clear()


def attach(agent: str, root) -> str:
    source = kb.attach(agent, str(root))
    asyncio.run(kb.index(source["id"]))
    return source["id"]


def search(agent: str, question: str, *words: str, **options):
    return asyncio.run(kb.retrieve(agent, question, list(words), **options))


# ── Reading documents ──────────────────────────────────────────────────────────────────


def test_an_arabic_pdf_reads_in_order():
    first, second = kb_reader.read(ARABIC_PDF)
    assert (first.page, second.page) == (1, 2)
    # Whole words, each number in its place, and the Latin words the right way round.
    assert "يحق للموظف 21 يوم إجازة سنوية مدفوعة بعد إتمام السنة الأولى." in first.text
    assert "خلال 48 ساعة (Medical report)." in first.text
    assert "الموارد البشرية 1204" in second.text
    assert [p.page for p in kb_reader.read(ARABIC_PDF, page=2)] == [2]
    assert kb_reader.read(ARABIC_PDF, page=9) == []


@pytest.mark.parametrize(
    ("seen", "read"),
    [
        ("%2.5 لدعم", "معدل 2.5%"),  # a percent sign drawn on either side of its number
        ("2.5% لدعم", "معدل 2.5%"),
        (")2026 ماع(", "(عام 2026)"),
        ("Rafiq app قيبطت", "تطبيق Rafiq app"),
        ("5 ىلإ 12 نم", "من 12 إلى 5"),
    ],
)
def test_a_line_is_put_together_from_where_its_letters_stand(seen, read):
    chars = [kb_reader._Char(ch, i * 5.0, i * 5.0 + 5) for i, ch in enumerate(seen)]
    random.Random(1).shuffle(chars)  # the stored order says nothing
    assert kb_reader._line(chars) == read


def test_word_headings_and_tables(tmp_path):
    path = tmp_path / "contract.docx"
    path.write_bytes(build_docx("# العقد\n\n## الدفعات\n\nالإيجار 450 دينار كل شهر.\n\n| القسم | الهاتف |\n|---|---|\n| الصيانة | 1204 |\n"))
    pieces = kb.split_file(kb_reader.read(path))
    assert pieces[0].heading == "العقد › الدفعات"
    assert "الإيجار 450 دينار كل شهر." in pieces[0].text and "الصيانة | 1204" in pieces[0].text


def test_files_that_cannot_be_read_are_counted_not_hidden(tmp_path):
    from PIL import Image

    Image.new("RGB", (200, 200), "white").save(tmp_path / "scan.pdf")
    (tmp_path / "broken.pdf").write_bytes(b"%PDF-1.4 nothing here")
    (tmp_path / "broken.docx").write_bytes(b"not a zip")
    with zipfile.ZipFile(tmp_path / "bomb.docx", "w") as z:
        z.writestr("word/document.xml", '<!DOCTYPE x [<!ENTITY a "b">]><x>&a;</x>')
    (tmp_path / "~$open.docx").write_bytes(b"Word's own note")
    (tmp_path / "good.md").write_text("The zebra lives here.", encoding="utf-8")
    attach("agent-a", tmp_path)
    source = kb.sources_for("agent-a")[0]
    assert (source["status"], source["files"], source["unread"], source["outdated"]) == ("ready", 5, 4, False)
    assert search("agent-a", "zebra", "zebra").passages


def test_a_pdf_passage_is_cited_by_its_page(tmp_path):
    (tmp_path / "hr.pdf").write_bytes(ARABIC_PDF.read_bytes())
    attach("agent-a", tmp_path)
    top = search("agent-a", "كم يوم الإجازة السنوية؟", "إجازة", "سنوية").passages[0]
    assert (top.rel_path, top.page) == ("hr.pdf", 1)
    assert kb.describe([top]).splitlines()[0].endswith("hr.pdf, page 1")
    found = kb.citation("agent-a", top.id)
    assert found["page"] == 1 and any("21 يوم" in line for line in found["context"])


def test_an_index_from_before_pdf_is_shown_as_worth_refreshing(tmp_path):
    (tmp_path / "a.md").write_text("Something.", encoding="utf-8")
    source = attach("agent-a", tmp_path)
    conn = kb._connect()
    conn.execute("UPDATE kb_sources SET reader = 1")
    conn.commit()
    conn.close()
    assert kb.sources_for("agent-a")[0]["outdated"]
    asyncio.run(kb.index(source))
    assert not kb.sources_for("agent-a")[0]["outdated"]


# ── The smarter order ──────────────────────────────────────────────────────────────────


class FakeLlm:
    """Answers with what `reply(system, user)` says."""

    def __init__(self, reply):
        self.reply, self.calls = reply, []

    async def complete(self, messages, max_tokens=None):
        self.calls.append(messages)
        out = self.reply(messages[0]["content"], messages[-1]["content"])
        if isinstance(out, Exception):
            raise out
        return out

    async def aclose(self):
        pass


def reader(reply) -> rerank.Reranker:
    return rerank.Reranker(FakeLlm(reply), "Reader", "openai", False)


def many(root):
    """Ten files on one topic; only one of them holds the answer, and words alone can't tell."""
    for i in range(10):
        fact = "It costs 450 dinars." if i == 7 else "See the office for more."
        (root / f"note{i}.md").write_text(f"# Rent {i}\n\nRent rent rent. {fact if i == 7 else fact * (i + 1)}\n", encoding="utf-8")
    return root


def test_the_model_puts_the_answer_first(tmp_path):
    attach("agent-a", many(tmp_path))

    def pick(_, user):
        numbered = re.findall(r"^\[(\d+)\] (\S+)", user, re.M)
        return f"Here: [{next(n for n, path in numbered if path == 'note7.md')}]"

    plain = search("agent-a", "how much is the rent?", "rent", reranker=None)
    ordered = search("agent-a", "how much is the rent?", "rent", reranker=reader(pick))
    assert ordered.passages[0].rel_path == "note7.md"
    assert len(ordered.passages) == len(plain.passages) == 6
    assert (ordered.reranker, ordered.reranker_provider) == ("Reader", "openai")
    # The rest keep the search's order after the one it chose.
    rest = [p.id for p in ordered.passages[1:]]
    assert rest == [p.id for p in plain.passages if p.id in rest][: len(rest)]


@pytest.mark.parametrize("reply", ["no idea", "", RuntimeError("down")])
def test_a_model_that_fails_leaves_the_order_alone(tmp_path, reply):
    attach("agent-a", many(tmp_path))
    plain = search("agent-a", "rent", "rent", reranker=None)
    found = search("agent-a", "rent", "rent", reranker=reader(lambda *_: reply))
    assert [p.id for p in found.passages] == [p.id for p in plain.passages]
    assert found.rerank_failed and found.reranker is None


def test_a_list_of_places():
    assert rerank.parse("[3, 1, 3, 99, 0]", 5) == [2, 0]
    assert rerank.parse("The passages [1] and [2] are about it.\n[2, 1]", 5) == [1, 0]
    assert rerank.parse("[]", 5) == []
    assert rerank.parse("none of them", 5) is None


# ── The test itself ────────────────────────────────────────────────────────────────────


def test_scores():
    assert search_quality.score([1, 2, None, 1]) == {"found": 3, "first": 2, "mrr": 0.625}
    assert search_quality.score([]) == {"found": 0, "first": 0, "mrr": 0.0}


def test_passages_come_from_many_files():
    rows = [(f"{f}{i}", "s", f"{f}.md", None, "x" * 200, None) for f in "abcd" for i in range(30)] + [("short", "s", "e.md", None, "hi", None)]
    picked = search_quality.pick(rows, 8, random.Random(3))
    assert sorted(r[2] for r in picked) == ["a.md", "a.md", "b.md", "b.md", "c.md", "c.md", "d.md", "d.md"]
    assert len(search_quality.pick(rows, 500, random.Random(3))) == 120


ANIMALS = ["zebra", "falcon", "camel", "otter", "badger", "heron", "lynx", "gecko", "bison", "magpie", "ferret", "walrus"]


def animals(root):
    for name in ANIMALS:
        (root / f"{name}.md").write_text(f"# The {name}\n\nThe {name} of this park eats {len(name)} kilos of food a day and sleeps near the old gate. " + "It is a calm animal. " * 4, encoding="utf-8")
    return root


def writer(system: str, user: str) -> str:
    """Questions about the animal of each passage; for «walrus», words that find nothing."""
    if system.startswith("You put"):
        return "[1]"
    if "test questions" in system:
        names = re.findall(r"^\[(\d+)\] The (\w+)", user, re.M)
        return "```json\n" + json.dumps([{"n": int(n), "question": f"What does the {name} eat?"} for n, name in names]) + "\n```"
    assert "kilos" not in user  # the key words are written from the question alone
    asked = re.findall(r"^\[(\d+)\] What does the (\w+)", user, re.M)
    return json.dumps([{"n": int(n), "words": [name]} for n, name in asked])


@pytest.fixture()
async def agent(monkeypatch):
    await init_db()
    async with SessionLocal() as session:
        row = LlmModel(name="KB agent", provider="openai", model_id="gpt-x")
        session.add(row)
        await session.commit()
        agent_id = row.id

    async def for_agent(_):
        return reader(writer)

    monkeypatch.setattr(rerank, "for_agent", for_agent)
    return agent_id


@pytest.fixture()
async def client():
    async with httpx.AsyncClient(transport=ASGITransport(app=__import__("rafiq_agent.main").main.app), base_url="http://test") as c:
        yield c


async def finished(client, base):
    for _ in range(200):
        body = (await client.get(base, headers=AUTH)).json()
        if body["running"] is None:
            return body
        await asyncio.sleep(0.02)
    raise AssertionError("the test never ended")


async def test_a_test_from_start_to_finish(agent, client, tmp_path):
    base = f"/settings/knowledge-bases/agents/{agent}/test"
    assert (await client.post(base, json={"count": 10}, headers=AUTH)).status_code == 400  # nothing to test
    source = kb.attach(agent, str(animals(tmp_path)))
    await kb.index(source["id"])
    r = await client.post(base, json={"count": 10}, headers=AUTH)
    assert r.status_code == 202 and r.json()["running"]
    body = await finished(client, base)
    result = body["last"]["result"]
    assert body["ready"] == result["questions"] == 10 and result["k"] == 6
    assert [v["key"] for v in result["variants"]] == ["words", "rerank"]
    assert result["variants"][0]["found"] == result["variants"][0]["first"] == 10 and result["misses"] == []
    assert result["in_use"] == "words" and body["before"] is None

    # The passage behind one question changes: that question goes, the rest are asked again.
    gone = search_quality.kept(agent)[0]
    name = re.search(r"the (\w+) eat", gone["question"]).group(1)
    (tmp_path / f"{name}.md").write_text("Nothing here any more.", encoding="utf-8")
    await kb.index(source["id"])
    await client.post(base, json={"count": 40, "rerank": False}, headers=AUTH)
    body = await finished(client, base)
    assert body["last"]["result"]["questions"] == 9
    assert body["before"] is None  # not the same questions: not compared

    await client.post(base, json={"rerank": False}, headers=AUTH)
    body = await finished(client, base)
    assert body["before"]["result"]["set"] == body["last"]["result"]["set"]

    kb.forget_agent(agent)
    assert search_quality.overview(agent)["last"] is None


async def test_a_miss_says_what_came_instead(agent, tmp_path):
    source = kb.attach(agent, str(animals(tmp_path)))
    await kb.index(source["id"])
    right = next(r for r in search_quality._rows(agent) if r[2] == "walrus.md")
    asked = [{"id": "q1", "question": "falcon?", "words": ["falcon"], "chunk_id": right[0]}]
    result = await search_quality.measure(agent, asked, None, "meaning", search_quality.Progress("t"))
    miss = result["misses"][0]
    assert (miss["right"]["rel_path"], miss["got"]["rel_path"], miss["found_by"]) == ("walrus.md", "falcon.md", [])


async def test_a_test_can_be_stopped_and_a_failure_is_shown(agent, client, tmp_path, monkeypatch):
    base = f"/settings/knowledge-bases/agents/{agent}/test"
    source = kb.attach(agent, str(animals(tmp_path)))
    await kb.index(source["id"])

    class Slow(FakeLlm):
        async def complete(self, messages, max_tokens=None):
            await asyncio.sleep(60)

    async def slow(_):
        return rerank.Reranker(Slow(None), "Slow", "openai", False)

    monkeypatch.setattr(rerank, "for_agent", slow)
    await client.post(base, json={}, headers=AUTH)
    await asyncio.sleep(0.05)
    body = (await client.delete(base, headers=AUTH)).json()
    assert body["running"] is None and body["last"] is None and body["error"] is None

    async def broken(_):
        return reader(lambda *_: RuntimeError("the provider is down"))

    monkeypatch.setattr(rerank, "for_agent", broken)
    await client.post(base, json={}, headers=AUTH)
    assert "down" in (await finished(client, base))["error"]


def test_an_estimate_counts_only_what_costs():
    rows = [("c", "s", "a.md", None, "x" * 900, None)] * 50
    paid = LlmModel(name="a", provider="openai", model_id="gpt-4o-mini")
    free = LlmModel(name="b", provider="ollama", model_id="qwen3")
    guess = search_quality.estimate(rows, 17, paid, free)
    assert 0 < guess["writing"]["10"] < guess["writing"]["40"] < 0.1
    assert guess["reading"] == {"10": 0.0, "20": 0.0, "40": 0.0, "17": 0.0} and guess["reader_kind"] == "free"


def test_a_slip_in_the_reply_costs_one_question():
    reply = 'Sure:\n[{"n": 1, "question": "a?"}, {"n": 2, "question": "b" oops}, {"n": "3", "question": "c?"}]'
    assert [(i["n"], i["question"]) for i in search_quality.parse_list(reply)] == [(1, "a?"), (3, "c?")]
    assert search_quality.parse_list("I can't do that.") == []


def test_a_model_on_this_computer_reads_less(tmp_path):
    attach("agent-a", many(tmp_path))
    local = reader(lambda *_: "[2]")
    local.local = True
    found = search("agent-a", "rent", "rent", reranker=local)
    sent = local.llm.calls[0][-1]["content"]
    assert len(re.findall(r"^\[\d+\]", sent, re.M)) == rerank.LOCAL_PASSAGES
    assert found.reranker_provider is None  # nothing left the computer


async def test_a_model_that_cannot_order_is_not_asked_every_time(agent, tmp_path):
    source = kb.attach(agent, str(animals(tmp_path)))
    await kb.index(source["id"])
    right = {r[2]: r[0] for r in search_quality._rows(agent)}
    asked = [{"id": n, "question": n, "words": [n, "animal"], "chunk_id": right[f"{n}.md"]} for n in ANIMALS]
    slow = reader(lambda *_: "no list")
    result = await search_quality.measure(agent, asked, slow, "rerank", search_quality.Progress("t"))
    assert len(slow.llm.calls) <= search_quality.GIVE_UP_AFTER + search_quality.AT_ONCE
    # No number is shown for an order it never gave.
    assert [v["key"] for v in result["variants"]] == ["words"] and result["in_use"] == "words"
    assert result["rerank_failed"] == len(ANIMALS)
