"""Unit tests for content pipeline assignment support in export_decks.py.

Run directly:
    pytest tools/test_export_decks.py -q
"""

from __future__ import annotations

import pytest

from export_decks import (
    expand_item,
    item_href,
    lesson_items,
    public_lesson_payload,
    validate_debates,
    validate_items,
    validate_milestones,
)


def test_expand_assignment_minimal() -> None:
    item = {"type": "assignment", "id": "agents_hw1", "title": "Build a ReAct Agent"}
    resolved, errors = expand_item(item, set(), set(), "test")
    assert errors == []
    assert resolved == {
        "type": "assignment",
        "id": "agents_hw1",
        "title": "Build a ReAct Agent",
    }


def test_expand_assignment_full() -> None:
    item = {
        "type": "assignment",
        "id": "agents_hw2",
        "title": "Build a Tool-Calling Agent",
        "templateHref": "https://colab.research.google.com/drive/xyz",
        "maxScore": 50,
    }
    resolved, errors = expand_item(item, set(), set(), "test")
    assert errors == []
    assert resolved == {
        "type": "assignment",
        "id": "agents_hw2",
        "title": "Build a Tool-Calling Agent",
        "templateHref": "https://colab.research.google.com/drive/xyz",
        "maxScore": 50,
    }


def test_expand_assignment_invalid_id() -> None:
    invalid_ids = [
        " a/b ",
        "x ",
        " x",
        "agents_*",
        "a/b",
        "",
        "A_B",
        "-abc",
        "_abc",
        "abc/def",
        None,
        123,
    ]
    for invalid in invalid_ids:
        item = {"type": "assignment", "id": invalid, "title": "Test Title"}
        resolved, errors = expand_item(item, set(), set(), "test")
        assert resolved is None
        assert any("assignment id must be a lowercase slug" in e for e in errors)


def test_expand_assignment_missing_title() -> None:
    for invalid_title in ["", "   ", None]:
        item = {"type": "assignment", "id": "agents_hw1", "title": invalid_title}
        resolved, errors = expand_item(item, set(), set(), "test")
        assert resolved is None
        assert any("needs a non-empty title" in e for e in errors)


def test_expand_assignment_invalid_template_href() -> None:
    item = {
        "type": "assignment",
        "id": "agents_hw1",
        "title": "HW1",
        "templateHref": "relative/path/not/allowed",
    }
    resolved, errors = expand_item(item, set(), set(), "test")
    assert resolved is None
    assert any("templateHref needs an absolute url or path" in e for e in errors)


def test_expand_assignment_invalid_max_score() -> None:
    for invalid in [True, False, 0, -10, "100", 25.5]:
        item = {
            "type": "assignment",
            "id": "agents_hw1",
            "title": "HW1",
            "maxScore": invalid,
        }
        resolved, errors = expand_item(item, set(), set(), "test")
        assert resolved is None
        assert any("maxScore must be a positive integer" in e for e in errors)


def test_item_href_behavior() -> None:
    assert item_href({"type": "problem", "id": "py_basics/sum"}) == "/problems/py_basics/sum"
    assert item_href({"type": "notebook", "id": "numpy/indexing"}) == "/notebooks/numpy/indexing"
    with pytest.raises(ValueError, match="No direct URL"):
        item_href({"type": "assignment", "id": "hw1"})
    with pytest.raises(ValueError, match="No direct URL"):
        item_href({"type": "link", "title": "Colab", "href": "https://colab.research.google.com"})


def test_assignment_placement_in_practice_and_homework() -> None:
    lesson = {
        "slug": "l01-intro",
        "title": "Intro",
        "practice": [
            {"type": "assignment", "id": "practice_nb", "title": "In-class Notebook"}
        ],
        "homework": {
            "due": "2026-10-20T23:59",
            "items": [
                {
                    "type": "assignment",
                    "id": "homework_nb",
                    "title": "Homework Notebook",
                    "templateHref": "https://colab.research.google.com/xyz",
                    "maxScore": 100,
                }
            ],
        },
    }
    practice, homework, errors = lesson_items(lesson, set(), set(), "test_class/l01-intro")
    assert errors == []
    assert len(practice) == 1
    assert practice[0] == {
        "type": "assignment",
        "id": "practice_nb",
        "title": "In-class Notebook",
    }
    assert len(homework) == 1
    assert homework[0] == {
        "type": "assignment",
        "id": "homework_nb",
        "title": "Homework Notebook",
        "templateHref": "https://colab.research.google.com/xyz",
        "maxScore": 100,
    }


def test_lesson_payload_manifest_structure() -> None:
    lesson = {
        "slug": "l01-intro",
        "title": "Intro",
        "deck": "intro_deck",
        "practice": [
            {
                "type": "assignment",
                "id": "practice_nb",
                "title": "In-class Notebook",
            }
        ],
        "homework": {
            "due": "2026-10-20T23:59",
            "items": [
                {
                    "type": "assignment",
                    "id": "homework_nb",
                    "title": "Homework Notebook",
                    "templateHref": "https://colab.research.google.com/xyz",
                    "maxScore": 50,
                }
            ],
        },
    }
    practice, hw_items, errors = lesson_items(lesson, set(), set(), "test_class/l01-intro")
    assert errors == []
    payload = {
        "slug": lesson["slug"],
        "title": lesson["title"],
        "deck": lesson["deck"],
        "practice": practice,
        "homework": {**lesson["homework"], "items": hw_items},
    }
    assert payload["practice"][0]["type"] == "assignment"
    assert payload["homework"]["items"][0]["type"] == "assignment"
    assert payload["homework"]["items"][0]["templateHref"] == "https://colab.research.google.com/xyz"
    assert payload["homework"]["items"][0]["maxScore"] == 50


def test_milestones_are_validated_and_exported() -> None:
    milestones = [
        {"date": "2026-11-24", "title": "Approve a topic", "kind": "deadline"},
        {
            "date": "2027-01-12",
            "title": "Project defense",
            "kind": "event",
            "tentative": True,
        },
    ]
    lesson = {
        "slug": "final-projects",
        "title": "Final Project",
        "deck": "final_projects",
        "practice": [],
        "milestones": milestones,
    }
    cls = {"slug": "test_class"}

    assert validate_milestones(lesson, "test_class/final-projects") == []
    assert public_lesson_payload(cls, lesson, set(), set())["milestones"] == milestones


@pytest.mark.parametrize(
    ("milestones", "message"),
    [
        ("not a list", "milestones must be a list"),
        ([{"date": "2026-02-30", "title": "Deadline", "kind": "deadline"}],
         "valid YYYY-MM-DD date"),
        ([{"date": "2026-11-24", "title": " ", "kind": "deadline"}],
         "non-empty title"),
        ([{"date": "2026-11-24", "title": "Date", "kind": "unknown"}],
         "kind must be"),
        ([{"date": "2026-11-24", "title": "Date", "kind": "event", "tentative": "yes"}],
         "tentative must be"),
    ],
)
def test_invalid_milestones_are_rejected(milestones: object, message: str) -> None:
    errors = validate_milestones({"milestones": milestones}, "test_class/final-projects")
    assert any(message in error for error in errors)


def test_validate_items_duplicate_assignment_id_rejected() -> None:
    cls = {
        "slug": "test-class",
        "lessons": [
            {
                "slug": "l01",
                "practice": [
                    {"type": "assignment", "id": "duplicate_id", "title": "Assignment 1"}
                ],
            },
            {
                "slug": "l02",
                "homework": {
                    "due": "2026-10-20T23:59",
                    "items": [
                        {"type": "assignment", "id": "duplicate_id", "title": "Assignment 2"}
                    ],
                },
            },
        ],
    }
    errors = validate_items(cls, set(), set())
    assert any("duplicate assignment id 'duplicate_id'" in e for e in errors)


def test_debates_are_validated_and_exported_without_deck() -> None:
    debates = [
        {
            "id": "debate-1",
            "title": "Regulate & Slow Down vs. Open Velocity",
            "motion": "Frontier AI development should be actively slowed down.",
            "teams": [
                {
                    "id": "openness-velocity",
                    "name": "Team 1 — For Openness and Velocity",
                    "members": ["Mariia Fadeeva", "Nikita Fadeev"],
                },
                {
                    "id": "regulation",
                    "name": "Team 2 — For Regulation",
                    "members": ["Dmitrii Kondratev", "Artem Grigorash"],
                },
            ],
        }
    ]
    lesson = {
        "slug": "l08-debate-1",
        "title": "Debate 1",
        "date": "2026-11-24",
        "practice": [],
        "debates": debates,
    }
    cls = {"slug": "test_class"}

    assert validate_debates(lesson, "test_class/l08-debate-1") == []
    payload = public_lesson_payload(cls, lesson, set(), set())
    assert payload["deck"] is None
    assert payload["debates"] == debates


@pytest.mark.parametrize(
    ("debates", "message"),
    [
        ("not a list", "debates must be a list"),
        ([{"id": "Bad ID", "title": "T", "teams": [{"id": "a", "name": "A"}, {"id": "b", "name": "B"}]}],
         "lowercase slug"),
        ([{"id": "d1", "title": "T", "teams": [{"id": "a", "name": "A"}]}],
         "at least 2 teams"),
        ([{"id": "d1", "title": "T", "teams": [{"id": "a", "name": "A"}, {"id": "a", "name": "B"}]}],
         "duplicate team id"),
        ([{"id": "d1", "title": "T", "teams": [{"id": "a", "name": "A", "members": [""]}, {"id": "b", "name": "B"}]}],
         "members must be a list"),
        (
            [
                {"id": "d1", "title": "T1", "teams": [{"id": "a", "name": "A"}, {"id": "b", "name": "B"}]},
                {"id": "d1", "title": "T2", "teams": [{"id": "a", "name": "A"}, {"id": "b", "name": "B"}]},
            ],
            "duplicate debate id",
        ),
    ],
)
def test_invalid_debates_are_rejected(debates: object, message: str) -> None:
    errors = validate_debates({"debates": debates}, "test_class/l08-debate-1")
    assert any(message in error for error in errors)


def test_expand_assignment_grade_only() -> None:
    item = {
        "type": "assignment",
        "id": "midterm",
        "title": "Midterm Grade (Lectures 1–6)",
        "maxScore": 100,
        "gradeOnly": True,
    }
    resolved, errors = expand_item(item, set(), set(), "test")
    assert errors == []
    assert resolved == {
        "type": "assignment",
        "id": "midterm",
        "title": "Midterm Grade (Lectures 1–6)",
        "maxScore": 100,
        "gradeOnly": True,
    }

    # False is accepted and omitted from output
    item_false = {"type": "assignment", "id": "hw1", "title": "HW1", "gradeOnly": False}
    resolved_f, errors_f = expand_item(item_false, set(), set(), "test")
    assert errors_f == []
    assert resolved_f == {"type": "assignment", "id": "hw1", "title": "HW1"}

    # Non-boolean rejected
    resolved_bad, errors_bad = expand_item(
        {"type": "assignment", "id": "midterm", "title": "Midterm", "gradeOnly": "yes"},
        set(),
        set(),
        "test",
    )
    assert resolved_bad is None
    assert any("gradeOnly must be a boolean" in e for e in errors_bad)

    # gradeOnly + accept conflict rejected
    resolved_conflict, errors_conflict = expand_item(
        {
            "type": "assignment",
            "id": "midterm",
            "title": "Midterm",
            "gradeOnly": True,
            "accept": ["pdf"],
        },
        set(),
        set(),
        "test",
    )
    assert resolved_conflict is None
    assert any("cannot set both gradeOnly and accept" in e for e in errors_conflict)


def test_expand_assignment_description() -> None:
    item = {
        "type": "assignment",
        "id": "final-project",
        "title": "Final Project",
        "description": "  Upload slides.\n\n1. Criterion A (1–10)  ",
        "maxScore": 100,
        "accept": ["pdf"],
    }
    resolved, errors = expand_item(item, set(), set(), "test")
    assert errors == []
    assert resolved == {
        "type": "assignment",
        "id": "final-project",
        "title": "Final Project",
        "description": "Upload slides.\n\n1. Criterion A (1–10)",
        "maxScore": 100,
        "accept": ["pdf"],
    }

    for invalid in ["", "   ", None, 42, ["a"]]:
        bad, errs = expand_item(
            {"type": "assignment", "id": "final-project", "title": "Final", "description": invalid},
            set(),
            set(),
            "test",
        )
        assert bad is None
        assert any("description must be a non-empty string" in e for e in errs)

