"""The server of the page against the fake exchange. A new Server is what Vercel starts: it remembers nothing."""

from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from decimal import Decimal
import json
from pathlib import Path
import time

import pytest

from tests.fake_exchange import KEY, SECRET
from trading_bot.server.daily import DailyOrder
from trading_bot.server.web import create_app

CRON_SECRET = "for the tests only"
ORDER = "/fapi/v1/order"


class Server:
    def __init__(self, **settings):
        self.app = create_app(**{"api_key": KEY, "api_secret": SECRET, "cron_secret": CRON_SECRET, **settings})

    def ask(self, address, method="GET", **headers):
        path, _, query = address.partition("?")
        seen = {}
        environ = {"REQUEST_METHOD": method, "PATH_INFO": path, "QUERY_STRING": query, **headers}
        answer = b"".join(self.app(environ, lambda status, fields: seen.update(status=status, fields=dict(fields))))
        self.cache = seen["fields"]["Cache-Control"]
        return int(seen["status"][:3]), json.loads(answer)

    def run_daily(self, secret=CRON_SECRET):
        return self.ask("/api/daily", HTTP_AUTHORIZATION=f"Bearer {secret}")

    def last(self):
        status, answer = self.ask("/api/position")
        assert status == 200
        return answer["last"]


@pytest.fixture
def server(route, exchange):
    set_clock(exchange, "2027-01-02T06:12:44+00:00")
    return Server()


def set_clock(exchange, moment):
    exchange.clock_offset_ms = int((datetime.fromisoformat(moment).timestamp() - time.time()) * 1000)


def orders_sent(exchange):
    return [(order["side"], order["quantity"]) for path, order in exchange.sent("POST") if path == ORDER]


def test_it_buys_on_even_days_and_sells_on_odd_ones(exchange, server):
    status, answer = server.run_daily()
    assert (status, answer) == (200, {"closed": None, "opened": 7001})
    assert orders_sent(exchange) == [("BUY", "0.002")]

    set_clock(exchange, "2027-01-03T06:40:00+00:00")
    assert Server().run_daily() == (200, {"closed": 7002, "opened": 7003})
    assert orders_sent(exchange)[1:] == [("SELL", "0.002"), ("SELL", "0.002")]
    assert exchange.position("BTCUSDT") == Decimal("-0.002")


def test_a_second_run_on_the_same_day_does_nothing(exchange, server):
    server.run_daily()
    set_clock(exchange, "2027-01-02T23:59:50+00:00")
    assert Server().run_daily() == (200, {"closed": None, "opened": None})

    set_clock(exchange, "2027-01-03T06:00:00+00:00")
    with ThreadPoolExecutor(5) as pool:
        list(pool.map(lambda _: server.run_daily(), range(5)))
    assert len(orders_sent(exchange)) == 3


@pytest.mark.parametrize("secret, settings", [
    ("", {}), ("wrong", {}), ("é", {}), ("", {"cron_secret": ""}), ("short", {"cron_secret": "short"}),
])
def test_only_the_timer_starts_the_order(exchange, route, secret, settings):
    assert Server(**settings).run_daily(secret)[0] == 401
    assert Server(**settings).ask("/api/daily")[0] == 401
    assert exchange.requests == []


def test_only_what_was_filled_is_closed(exchange, server):
    exchange.filled_share = Decimal("0.5")
    server.run_daily()
    exchange.filled_share = Decimal(1)
    set_clock(exchange, "2027-01-03T06:00:00+00:00")
    server.run_daily()
    assert orders_sent(exchange) == [("BUY", "0.002"), ("SELL", "0.001"), ("SELL", "0.002")]


def test_a_position_that_was_closed_by_hand_is_not_closed_again(exchange, server):
    server.run_daily()
    close_by_hand(exchange)
    assert server.last()["isOpen"] is False

    set_clock(exchange, "2027-01-03T06:00:00+00:00")
    assert server.run_daily()[1]["closed"] is None


def close_by_hand(exchange):
    exchange.accept("by-hand", {
        "symbol": "BTCUSDT", "side": "SELL", "clientOrderId": "by-hand", "executedQty": "0.002", "updateTime": 1})


def test_if_closing_fails_nothing_new_is_opened(exchange, server):
    server.run_daily()
    set_clock(exchange, "2027-01-03T06:00:00+00:00")
    exchange.faults[ORDER] = (400, {"code": -2019, "msg": "Margin is insufficient."})
    status, answer = server.run_daily()
    assert (status, "Margin" in answer["error"]) == (502, False)
    assert len(orders_sent(exchange)) == 2

    exchange.faults.clear()
    assert server.run_daily() == (200, {"closed": 7002, "opened": 7003})


def test_an_unclear_order_is_looked_for_and_not_sent_again(exchange, server):
    exchange.faults[ORDER] = "accept, then hang up"
    assert server.run_daily() == (200, {"closed": None, "opened": 7001})
    assert len(orders_sent(exchange)) == 1


def test_the_page_gets_the_order_as_it_was_sent(exchange, server):
    assert server.last() is None
    server.run_daily()
    last = Server().last()

    sent = next(text for method, path, text in exchange.requests if method == "POST")
    signed, _, signature = sent.partition("&signature=")
    assert last["signed"] == f"{signed}&signature={signature[:12]}…"
    assert last["payload"] == {
        "symbol": "BTCUSDT", "side": "BUY", "type": "MARKET", "quantity": "0.002",
        "newClientOrderId": f"daily-open-{last['written']}", "newOrderRespType": "RESULT"}
    assert f"timestamp={last['written']}" in signed
    assert last["record"] == exchange.orders[last["payload"]["newClientOrderId"]]
    assert 0 <= last["order"]["time"] - last["written"] < 5_000
    assert (last["order"]["price"], last["order"]["orderId"], last["isOpen"]) == ("93120.40", 7001, True)
    assert all(secret not in json.dumps(last) for secret in (KEY, SECRET, CRON_SECRET, signature))


def test_orders_from_somewhere_else_are_not_shown(exchange, server):
    close_by_hand(exchange)
    assert server.last() is None


def test_an_order_that_nobody_filled_is_no_position(exchange, server):
    exchange.filled_share = Decimal(0)
    server.run_daily()
    assert server.last() is None
    exchange.filled_share = Decimal(1)
    assert Server().run_daily()[1]["opened"] == 7002


def test_the_exchange_is_asked_once_for_many_visitors(exchange, server):
    server.run_daily()
    exchange.requests.clear()
    with ThreadPoolExecutor(8) as pool:
        list(pool.map(lambda visitor: server.ask(f"/api/position?visitor={visitor}"), range(20)))
        list(pool.map(lambda _: server.ask("/api/market?symbol=BTCUSDT"), range(20)))
    asked = [path for _, path, _ in exchange.requests]

    assert asked.count("/fapi/v1/allOrders") == 1
    assert asked.count("/fapi/v1/depth") <= 2


def test_how_long_an_answer_may_be_kept(server):
    server.ask("/api/position")
    assert server.cache == "public, max-age=0, s-maxage=60, stale-while-revalidate=300"
    server.ask("/api/market?symbol=ETHUSDT")
    assert server.cache == "public, max-age=0, s-maxage=1, stale-while-revalidate=5"
    server.run_daily()
    assert server.cache == "no-store"


@pytest.mark.parametrize("settings", [{"api_key": ""}, {"api_secret": " "}, {"api_key": "wrong"}])
def test_without_a_valid_key_the_page_gets_no_order(exchange, route, settings):
    server = Server(**settings)
    assert server.last() is None
    assert server.run_daily()[0] == 502
    assert server.ask("/api/market?symbol=BTCUSDT")[0] == 200


def test_a_dead_exchange_is_told(exchange, server):
    exchange.close()
    assert server.last() is None
    assert server.ask("/api/market?symbol=BTCUSDT") == (502, {"error": "The test exchange doesn't answer at the moment."})
    assert server.cache == "no-store"


def test_the_market_is_passed_on(server):
    status, answer = server.ask("/api/market?symbol=SOLUSDT")
    assert (status, set(answer)) == (200, {"depth", "trades"})


@pytest.mark.parametrize("address, method", [
    ("/api/market", "GET"), ("/api/market?symbol=../order", "GET"), ("/api/keys", "GET"), ("/api/order", "POST"),
    ("/api/daily", "POST"), ("/api/position", "DELETE"),
])
def test_other_addresses_do_not_exist(exchange, server, address, method):
    assert server.ask(address, method, HTTP_AUTHORIZATION=f"Bearer {CRON_SECRET}")[0] == 404
    assert exchange.requests == []


def test_a_fault_of_the_server_shows_no_details(server, monkeypatch):
    def fail(self):
        raise RuntimeError("with a secret")

    monkeypatch.setattr(DailyOrder, "read_last", fail)
    status, answer = server.ask("/api/position")
    assert (status, "secret" in json.dumps(answer)) == (500, False)


def test_only_the_testnet_is_asked(route, server):
    server.run_daily()
    server.ask("/api/position")
    server.ask("/api/market?symbol=SOLUSDT")
    assert route.hosts == {"https://demo-fapi.binance.com", "https://testnet.binancefuture.com"}


def shape(value):
    if isinstance(value, dict):
        return {name: shape(item) for name, item in value.items()}
    return type(value)


def test_the_browser_tests_know_what_the_server_answers(server):
    """tests/shared/position.json stands in for this server in web/tests/browser."""

    known = json.loads((Path(__file__).parent / "shared" / "position.json").read_text(encoding="utf-8"))
    server.run_daily()
    answer = server.last()
    # The real exchange says more about an order than the fake one.
    known["last"]["record"] = {name: known["last"]["record"][name] for name in answer["record"]}
    assert shape(known) == shape({"last": answer})
