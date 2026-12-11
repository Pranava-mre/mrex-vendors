import unittest
from contextlib import contextmanager
from unittest.mock import patch

from app import app


class MaterialUpdateTests(unittest.TestCase):
    def setUp(self):
        self.client = app.test_client()

    def test_invalid_requests_do_not_open_a_transaction(self):
        valid = {"vendor": "Vendor", "name": "Item", "mat_id": "ID", "keywords": []}
        invalid_payloads = [
            [],
            {"items": [valid, {**valid, "mat_id": "   "}]},
            {"items": [valid, {**valid, "keywords": "bad"}]},
            {"items": [valid, None]},
        ]
        with patch("app.get_cursor") as get_cursor:
            for payload in invalid_payloads:
                with self.subTest(payload=payload):
                    response = self.client.post("/api/materials", json=payload)
                    self.assertEqual(response.status_code, 400)
            get_cursor.assert_not_called()

    def test_valid_rows_are_normalized_and_saved(self):
        class Cursor:
            rowcount = 0

            def __init__(self):
                self.calls = []

            def execute(self, statement, params):
                self.calls.append((statement, params))

        cursor = Cursor()

        @contextmanager
        def fake_cursor():
            yield cursor

        with patch("app.get_cursor", fake_cursor):
            response = self.client.post("/api/materials", json={"items": [{
                "vendor": "Vendor", "name": "Item", "mat_id": " ID ",
                "keywords": [" one ", "", "two"],
            }]})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.get_json(), {"updated": 0, "inserted": 1})
        self.assertEqual(cursor.calls[0][1], ("ID", ["one", "two"], "Vendor", "Item"))
        self.assertEqual(cursor.calls[1][1], ("Vendor", "Item", "ID", ["one", "two"]))


if __name__ == "__main__":
    unittest.main()