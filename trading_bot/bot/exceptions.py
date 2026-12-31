"""Errors that the command line reports without a traceback."""

from __future__ import annotations


class TradingBotError(Exception):
    """Base class of all errors below."""


class ConfigurationError(TradingBotError):
    """A key is missing, or a setting has a value that is not allowed."""


class ValidationError(TradingBotError):
    """The order breaks a rule of the exchange or is incomplete."""


class NetworkError(TradingBotError):
    """A request that only reads got no answer."""


class OutcomeUnknownError(TradingBotError):
    """An order was sent, but the answer does not say whether it was accepted."""


class BinanceAPIError(TradingBotError):
    """Binance answered with an error."""

    def __init__(
        self,
        message: str,
        *,
        status_code: int | None = None,
        error_code: int | None = None,
    ) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.error_code = error_code

    def __str__(self) -> str:
        details = [super().__str__()]
        if self.status_code is not None:
            details.append(f"HTTP status {self.status_code}")
        if self.error_code is not None:
            details.append(f"Binance code {self.error_code}")
        return ", ".join(details)
