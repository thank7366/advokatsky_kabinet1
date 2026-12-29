import os
import tempfile
import unittest

# Keep test data isolated from the real site database.
_test_data = tempfile.TemporaryDirectory()
os.environ["DATA_DIR"] = _test_data.name
os.environ.pop("RAILWAY_ENVIRONMENT", None)

import server


class ValidationTests(unittest.TestCase):
    def test_lead_statuses_are_explicit_and_complete(self):
        self.assertEqual(server.LEAD_STATUSES, ('Новая', 'В работе', 'Ожидает клиента', 'Завершена'))

    def test_clean_trims_and_limits_input(self):
        self.assertEqual(server.clean("  example  ", 5), "examp")
        self.assertEqual(server.clean(None, 5), "")

    def test_parse_positive_id_accepts_positive_integers(self):
        self.assertEqual(server.parse_positive_id("12"), 12)
        self.assertEqual(server.parse_positive_id(1), 1)

    def test_parse_positive_id_rejects_invalid_values(self):
        for value in (None, "", "abc", "1.5", 1.5, True, 0, -1, [], {}):
            with self.subTest(value=value):
                self.assertIsNone(server.parse_positive_id(value))

    def test_access_code_has_six_groups_and_expected_alphabet(self):
        code = server.make_access_code()
        self.assertRegex(code, r"^[A-HJ-NP-Z2-9]{4}(-[A-HJ-NP-Z2-9]{4}){5}$")


    def test_rate_limiter_recovers_from_malformed_stored_hits(self):
        import hashlib
        key = "test-malformed-rate-limit"
        digest = hashlib.sha256(key.encode()).hexdigest()
        with server.conn() as connection:
            connection.execute(
                "INSERT OR REPLACE INTO rate_limits(key,hits,updated) VALUES(?,?,?)",
                (digest, '["invalid", true, null]', 1),
            )
        self.assertTrue(server.rate_ok(key, limit=2, period=300))

    def test_password_hash_is_stable_for_same_salt(self):
        salt = b"0123456789abcdef"
        first = server.pw_hash("example-password", salt)
        self.assertEqual(first, server.pw_hash("example-password", salt))
        self.assertNotEqual(first, server.pw_hash("different-password", salt))
        self.assertNotEqual(first, server.pw_hash("example-password", b"fedcba9876543210"))


if __name__ == "__main__":
    unittest.main()
