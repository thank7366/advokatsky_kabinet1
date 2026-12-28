import tempfile
import unittest
from pathlib import Path

import antivirus


class AntivirusSafetyTests(unittest.TestCase):
    def test_eicar_fixture_is_detected_without_execution(self):
        with tempfile.TemporaryDirectory() as folder:
            target = Path(folder) / "eicar-test.txt"
            target.write_bytes(antivirus.EICAR)
            findings = antivirus.scan_file(target, "eicar-test.txt", "full", {})
            self.assertTrue(any("EICAR" in item[1] for item in findings))

    def test_double_extension_is_flagged(self):
        with tempfile.TemporaryDirectory() as folder:
            target = Path(folder) / "invoice.pdf.php"
            target.write_text("ordinary test content", encoding="utf-8")
            findings = antivirus.scan_file(target, "uploads/invoice.pdf.php", "full", {})
            self.assertTrue(any("Двойное расширение" in item[1] for item in findings))

    def test_quarantine_path_resolver_rejects_outside_path(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder) / "root"
            outside = Path(folder) / "outside.txt"
            root.mkdir()
            outside.write_text("test", encoding="utf-8")
            with self.assertRaises(ValueError):
                antivirus.safe_resolve(str(outside), [root])

    def test_code_scanner_flags_suspicious_python_without_running_it(self):
        with tempfile.TemporaryDirectory() as folder:
            target = Path(folder) / "sample.py"
            target.write_text("eval('1 + 1')", encoding="utf-8")
            findings = antivirus.scan_file(target, "sample.py", "full", {})
            self.assertTrue(any("Динамическое выполнение" in item[1] for item in findings))


if __name__ == "__main__":
    unittest.main()
