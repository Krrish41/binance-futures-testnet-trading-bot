import json

import pytest

from tests.fake_exchange import SECRET

BUY = ("--symbol", "BTCUSDT", "--side", "BUY", "--quantity", "0.001")


def without(params, *names):
    return {key: value for key, value in params.items() if key not in names}


def test_market_order(exchange, run):
    code, out, err = run(*BUY, "--order-type", "MARKET")

    assert (code, err) == (0, "")
    assert out.startswith("MARKET BUY 0.001 BTCUSDT\nAccepted by the testnet: order 7001, status FILLED\n"
                          "Executed 0.001 at an average price of 93120.4\n")
    [(path, params)] = exchange.sent("POST")
    assert path == "/fapi/v1/order"
    assert without(params, "newClientOrderId", "timestamp", "signature") == {
        "symbol": "BTCUSDT", "side": "BUY", "type": "MARKET", "quantity": "0.001",
        "newOrderRespType": "RESULT", "recvWindow": "5000",
    }


def test_an_order_is_filled_even_if_its_price_cannot_be_read(exchange, run):
    exchange.read_faults["/fapi/v1/order"] = (500, {"code": -1000, "msg": "Unknown error."})

    code, out, _ = run(*BUY, "--order-type", "MARKET")

    assert (code, "Executed 0.001, the price could not be read\n" in out) == (0, True)
    assert len(exchange.sent("POST")) == 1


def test_limit_order(exchange, run):
    code, out, _ = run(*BUY, "--order-type", "LIMIT", "--price", "90000.10", "--time-in-force", "ioc")

    assert (code, "Nothing executed yet\n" in out) == (0, True)
    [(path, params)] = exchange.sent("POST")
    assert path == "/fapi/v1/order"
    assert (params["type"], params["price"], params["timeInForce"]) == ("LIMIT", "90000.1", "IOC")


def test_stop_order_goes_to_the_address_for_conditional_orders(exchange, run):
    code, out, _ = run(*BUY, "--order-type", "STOP", "--price", "96000", "--stop-price", "95500")

    assert code == 0
    assert "conditional order 3000000041, status NEW" in out
    [(path, params)] = exchange.sent("POST")
    assert path == "/fapi/v1/algoOrder"
    assert without(params, "clientAlgoId", "timestamp", "signature") == {
        "symbol": "BTCUSDT", "side": "BUY", "type": "STOP", "quantity": "0.001", "timeInForce": "GTC",
        "price": "96000", "algoType": "CONDITIONAL", "triggerPrice": "95500", "recvWindow": "5000",
    }


@pytest.mark.parametrize("order", [
    ("--order-type", "MARKET"),
    ("--order-type", "STOP", "--price", "96000", "--stop-price", "95500"),
])
def test_an_order_whose_answer_got_lost_is_found_again(exchange, run, order):
    exchange.faults = {path: "accept, then hang up" for path in ("/fapi/v1/order", "/fapi/v1/algoOrder")}

    code, out, _ = run(*BUY, *order)

    assert code == 0
    assert "Accepted by the testnet" in out
    assert len(exchange.sent("POST")) == 1


def test_an_order_that_cannot_be_found_is_reported_with_its_id(exchange, run):
    exchange.faults["/fapi/v1/order"] = (503, {"code": -1000, "msg": "Unknown error"})

    code, out, err = run(*BUY, "--order-type", "MARKET")

    [(_, params)] = exchange.sent("POST")
    assert (code, out) == (1, "")
    assert f"client order ID {params['newClientOrderId']} before you send it again" in err


def test_dry_run_needs_no_keys_and_sends_nothing(exchange, run, monkeypatch):
    monkeypatch.delenv("BINANCE_API_KEY")
    monkeypatch.delenv("BINANCE_API_SECRET")

    code, out, _ = run(*BUY, "--order-type", "LIMIT", "--price", "95000", "--dry-run")

    assert code == 0
    assert "was not sent" in out
    assert exchange.sent("POST") == []


def test_dry_run_still_rejects_a_bad_order(exchange, run):
    code, _, err = run(*BUY, "--order-type", "LIMIT", "--price", "95000.15", "--dry-run")

    assert code == 1
    assert "95000.1 and 95000.2" in err


def test_without_keys_nothing_is_requested(exchange, run, monkeypatch):
    monkeypatch.delenv("BINANCE_API_SECRET")

    code, _, err = run(*BUY, "--order-type", "MARKET")

    assert code == 1
    assert "BINANCE_API_SECRET" in err
    assert exchange.requests == []


def test_the_real_exchange_is_refused_before_any_request(exchange, run, monkeypatch):
    monkeypatch.setenv("BINANCE_BASE_URL", "https://fapi.binance.com")

    code, _, err = run(*BUY, "--order-type", "MARKET")

    assert code == 1
    assert "not a testnet address" in err
    assert exchange.requests == []


def test_json_output(exchange, run):
    code, out, _ = run(*BUY, "--order-type", "MARKET", "--json")
    result = json.loads(out)
    assert (code, result["sent"], result["answer"]["orderId"]) == (0, True, 7001)

    code, out, err = run(*BUY, "--order-type", "LIMIT", "--json")
    assert (code, out) == (1, "")
    assert json.loads(err) == {"error": "ValidationError", "message": "LIMIT orders need a price."}


def test_the_log_holds_neither_secret_nor_signature(exchange, run, tmp_path):
    run(*BUY, "--order-type", "MARKET")
    exchange.faults["/fapi/v1/order"] = "accept, then hang up"
    run(*BUY, "--order-type", "MARKET")

    log = (tmp_path / "trading_bot.log").read_text(encoding="utf-8")
    signatures = [params["signature"] for method in ("GET", "POST")
                  for _, params in exchange.sent(method) if "signature" in params]
    assert len(signatures) == 4
    assert "POST /fapi/v1/order symbol=BTCUSDT" in log
    for hidden in (SECRET, "test-key", *signatures):
        assert hidden not in log


def test_keys_are_not_taken_from_the_command_line(run):
    with pytest.raises(SystemExit) as stop:
        run(*BUY, "--order-type", "MARKET", "--api-key", "x")
    assert stop.value.code == 2


def test_a_setting_that_is_no_number_is_a_usage_error(run, monkeypatch):
    monkeypatch.setenv("BINANCE_RECV_WINDOW", "soon")

    with pytest.raises(SystemExit) as stop:
        run(*BUY, "--order-type", "MARKET")
    assert stop.value.code == 2
