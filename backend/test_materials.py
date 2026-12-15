import sqlite3
import unittest
from contextlib import contextmanager
from types import SimpleNamespace
from unittest.mock import patch

from app import app
from psycopg2 import sql


def sqlite_sql(statement):
    if isinstance(statement, sql.Composed):
        return "".join(sqlite_sql(part) for part in statement.seq)
    if isinstance(statement, sql.Identifier):
        return ".".join('"' + part.replace('"', '""') + '"' for part in statement.strings)
    return statement.string


class TableViewTests(unittest.TestCase):
    def setUp(self):
        self.client = app.test_client()
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)
        self.db.row_factory = sqlite3.Row
        self.db.execute("ATTACH DATABASE ':memory:' AS public")
        self.db.execute(
            'CREATE TABLE public.material_id_table '
            '("Vendor Name" TEXT, "Mat Name" TEXT, "Mat ID" TEXT, "Keywords" TEXT)'
        )
        self.db.executemany(
            "INSERT INTO public.material_id_table VALUES (?, ?, ?, ?)",
            [
                ("Vendor", "one", "zeta", None),
                ("Vendor", "two", "Alpha", None),
                ("Vendor", "three", "Alpha", None),
                ("Vendor", "four", "beta", None),
                ("Vendor", "five", None, None),
                ("Vendor", "six", "", None),
            ],
        )
        self.db.execute('CREATE TABLE public.other_table ("Mat ID" TEXT)')
        self.db.execute("INSERT INTO public.other_table VALUES ('test')")

    @contextmanager
    def cursor(self):
        db = self.db

        class Cursor:
            def execute(self, statement, params=None):
                if isinstance(statement, str) and "information_schema.tables" in statement:
                    self.metadata = db.execute(
                        "SELECT 1 FROM public.sqlite_master WHERE type = 'table' AND name = ?",
                        (params[1],),
                    ).fetchone()
                    self.is_metadata = True
                    return
                self.is_metadata = False
                self.result = db.execute(sqlite_sql(statement).replace("%s", "?"), params or ())
                self.description = [SimpleNamespace(name=column[0]) for column in self.result.description]

            def fetchone(self):
                if self.is_metadata:
                    return self.metadata
                row = self.result.fetchone()
                return dict(row) if row is not None else None

            def fetchall(self):
                return [dict(row) for row in self.result.fetchall()]

        yield Cursor()

    def test_material_ids_are_sorted_and_counted_across_pages(self):
        with patch("app.get_cursor", self.cursor), patch("app.SCHEMA", "public"):
            first = self.client.get("/api/tables/material_id_table?limit=2&offset=0").get_json()
            second = self.client.get("/api/tables/material_id_table?limit=2&offset=2").get_json()
            third = self.client.get("/api/tables/material_id_table?limit=2&offset=4").get_json()

        self.assertEqual(first["columns"], ["Vendor Name", "Mat Name", "Mat ID", "Mat ID Count", "Keywords"])
        self.assertEqual(first["total"], 6)
        rows = first["rows"] + second["rows"] + third["rows"]
        self.assertEqual([row["Mat ID"] for row in rows], ["", "Alpha", "Alpha", "beta", "zeta", None])
        self.assertEqual([row["Mat ID Count"] for row in rows], [0, 2, 2, 1, 1, 0])

    def test_other_tables_are_unchanged(self):
        with patch("app.get_cursor", self.cursor), patch("app.SCHEMA", "public"):
            response = self.client.get("/api/tables/other_table")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.get_json()["columns"], ["Mat ID"])
        self.assertEqual(response.get_json()["rows"], [{"Mat ID": "test"}])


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