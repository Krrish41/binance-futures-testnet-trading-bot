"""Custom exceptions for the trading bot."""

from __future__ import annotations


class TradingBotError(Exception):
    """Base exception for all application-specific failures."""


class ConfigurationError(TradingBotError):
    """Raised when required application configuration is missing."""


class ValidationError(TradingBotError):
    """Raised when user input or exchange rules are invalid."""


class NetworkError(TradingBotError):
    """Raised when a network operation fails."""


class BinanceAPIError(TradingBotError):
    """Raised when Binance returns an API error."""

    def __init__(
        self,
        message: str,
        *,
        status_code: int | None = None,
        error_code: int | None = None,
        payload: object | None = None,
    ) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.error_code = error_code
        self.payload = payload

    def __str__(self) -> str:
        details = [super().__str__()]
        if self.status_code is not None:
            details.append(f"status={self.status_code}")
        if self.error_code is not None:
            details.append(f"code={self.error_code}")
        return " | ".join(details)
