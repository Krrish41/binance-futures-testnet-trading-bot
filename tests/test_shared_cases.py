"""The page has its own copy of the checks. Both sides are tested with the same list of cases."""

from scripts.write_order_cases import TARGET, build


def test_the_shared_cases_are_what_the_command_line_answers_today():
    written = TARGET.read_text(encoding="utf-8")

    assert written == build(), "Run: python -m scripts.write_order_cases"
