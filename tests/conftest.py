import pytest
import requests

from tests.fake_exchange import KEY, SECRET, FakeExchange, ToFakeExchange
from trading_bot import cli


@pytest.fixture
def exchange():
    fake = FakeExchange()
    yield fake
    fake.close()


@pytest.fixture
def route(exchange, monkeypatch):
    adapter = ToFakeExchange(exchange)
    monkeypatch.setattr(requests.Session, "get_adapter", lambda self, url: adapter)
    monkeypatch.setenv("NO_PROXY", "*")
    return adapter


@pytest.fixture
def run(route, monkeypatch, tmp_path, capsys):
    """Run the command line against the fake exchange: run("--symbol", ...) -> code, out, err."""

    for name in ("BINANCE_BASE_URL", "BINANCE_RECV_WINDOW", "BINANCE_TIMEOUT"):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setenv("BINANCE_API_KEY", KEY)
    monkeypatch.setenv("BINANCE_API_SECRET", SECRET)
    monkeypatch.setenv("TRADING_BOT_LOG_DIR", str(tmp_path))
    monkeypatch.setattr(cli, "load_dotenv", lambda: None)

    def call(*args):
        code = cli.main([str(arg) for arg in args])
        out, err = capsys.readouterr()
        return code, out, err

    return call
