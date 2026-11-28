"""Estimated USD prices per million input and output tokens."""

from __future__ import annotations

PRICES_PER_MILLION: dict[str, tuple[float, float]] = {
    "gpt-4o-mini": (0.15, 0.60),
    "gpt-4o": (2.50, 10.00),
    "deepseek-chat": (0.27, 1.10),
    "mimo-v2.6-pro": (0.50, 2.00),
    "gemini-2.0-flash": (0.10, 0.40),
}
DEFAULT_PRICE_PER_MILLION = (1.00, 3.00)


def estimate_cost_usd(model: str, prompt_tokens: int, completion_tokens: int) -> float:
    """Return a six-decimal estimate from aggregate token counts."""
    input_price, output_price = PRICES_PER_MILLION.get(model, DEFAULT_PRICE_PER_MILLION)
    return round((prompt_tokens * input_price + completion_tokens * output_price) / 1_000_000, 6)
