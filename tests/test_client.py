import pytest

from tests.fake_exchange import KEY, SECRET
from trading_bot.bot.client import BinanceFuturesClient
from trading_bot.bot.exceptions import BinanceAPIError, ConfigurationError, NetworkError, OutcomeUnknownError

ORDER = {"symbol": "BTCUSDT", "side": "BUY", "type": "MARKET", "quantity": "0.001", "newClientOrderId": "a1"}


@pytest.fixture
def client(route):
    return BinanceFuturesClient(api_key=KEY, api_secret=SECRET)


def test_signature_matches_the_example_in_the_binance_documentation():
    # developers.binance.com, USDS-M Futures, General Info, "HMAC Keys", example 1.
    # Key and secret are the published example values and open no account.
    client = BinanceFuturesClient(
        api_secret="2b5eb11e18796d12d88f13dc27dbbd02c2cc51ff7059765ed9821957d82bb4d9"
    )
    text = (
        "symbol=BTCUSDT&side=BUY&type=LIMIT&quantity=1&price=9000&timeInForce=GTC"
        "&recvWindow=5000&timestamp=1591702613943"
    )

    assert client.sign(text) == "3c661234138461fcc7a7d8746c6558c9842d4e10870d2ecbedf7777cad694af9"


@pytest.mark.parametrize("url", [
    "https://fapi.binance.com",
    "https://api.binance.com",
    "http://testnet.binancefuture.com",
    "https://testnet.binancefuture.com.example.org",
    "https://testnet.binancefuture.com@example.org",
    "https://testnet.binancefuture.com:8443",
    "https://testnet.binancefuture.com/../x",
    "https://testnet.binancefuture.com?x=1",
    "",
])
def test_any_address_but_the_testnet_is_refused(url):
    with pytest.raises(ConfigurationError):
        BinanceFuturesClient(base_url=url)


@pytest.mark.parametrize("url", ["https://testnet.binancefuture.com/", "https://demo-fapi.binance.com"])
def test_both_testnet_addresses_are_used_as_given(exchange, route, url):
    BinanceFuturesClient(base_url=url).get_server_time()

    assert route.hosts == {url.rstrip("/")}


def test_a_redirect_is_not_followed(exchange, client):
    exchange.redirect_to = "https://fapi.binance.com/fapi/v1/time"

    with pytest.raises(BinanceAPIError):
        client.get_server_time()
    assert len(exchange.requests) == 1


@pytest.mark.parametrize("hours", [-3, 3])
def test_a_wrong_clock_on_this_computer_does_no_harm(exchange, client, hours):
    exchange.clock_offset_ms = hours * 3_600_000

    assert client.place_order("/fapi/v1/order", ORDER)["status"] == "FILLED"


def test_a_wrong_secret_is_reported_with_the_code_of_binance(exchange, route):
    client = BinanceFuturesClient(api_key=KEY, api_secret="wrong")

    with pytest.raises(BinanceAPIError) as caught:
        client.place_order("/fapi/v1/order", ORDER)
    assert (caught.value.status_code, caught.value.error_code) == (400, -1022)


def test_too_many_requests_says_how_long_to_wait(exchange, client):
    exchange.faults["/fapi/v1/order"] = (429, {"code": -1003, "msg": "Too many requests."})
    exchange.retry_after = "17"

    with pytest.raises(BinanceAPIError, match="Wait 17 seconds"):
        client.place_order("/fapi/v1/order", ORDER)


@pytest.mark.parametrize("fault", [
    "accept, then hang up",
    (503, {"code": -1000, "msg": "Unknown error, please check your request or try again later."}),
    (408, "timeout"),
    (200, "not JSON"),
])
def test_an_order_without_a_clear_answer_is_unknown_and_sent_only_once(exchange, client, fault):
    exchange.faults["/fapi/v1/order"] = fault

    with pytest.raises(OutcomeUnknownError):
        client.place_order("/fapi/v1/order", ORDER)
    assert len(exchange.sent("POST")) == 1


def test_a_dead_server_is_a_network_error_when_nothing_was_ordered(exchange, client):
    exchange.close()

    with pytest.raises(NetworkError):
        client.place_order("/fapi/v1/order", ORDER)


def test_a_failed_search_does_not_show_its_signature(exchange, client, monkeypatch, caplog):
    monkeypatch.setattr(client, "get_server_time", lambda: 1591702613943)
    search = {"symbol": "BTCUSDT", "origClientOrderId": "a1"}
    signature = client.sign("symbol=BTCUSDT&origClientOrderId=a1&recvWindow=5000&timestamp=1591702613943")
    exchange.close()

    with caplog.at_level("INFO"), pytest.raises(NetworkError) as caught:
        client.find_order("/fapi/v1/order", search)
    assert "origClientOrderId=a1" in caplog.text
    assert signature not in caplog.text + str(caught.value)


@pytest.mark.parametrize("settings", [{"recv_window": 0}, {"recv_window": 60_001}, {"timeout": 0}])
def test_settings_outside_the_limits_are_refused(settings):
    with pytest.raises(ConfigurationError):
        BinanceFuturesClient(**settings)
