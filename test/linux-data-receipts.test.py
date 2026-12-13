"""Memory-only tests of Linux DATA receipt validation and exit handling."""

import io
import json
from pathlib import Path
import runpy
import sys
import unittest
from unittest.mock import Mock, patch


CHECKS = runpy.run_path(str(Path(__file__).resolve().parents[1] / "scripts" / "test-linux-data.py"))


def data(name):
    minimum, label = CHECKS["SUITES"][name]
    ids = sorted(CHECKS["REQUIRED"].get(name, ()))
    ids.extend(f"case-{i}" for i in range(minimum - len(ids)))
    row = dict.fromkeys(CHECKS["ZERO"], 0)
    if name == "provider":
        row.update(pythonHarnessExecutions=0, installedSDKOrCoreEvaluation=0)
    return dict(row, qualification=label, passed=minimum, cases=[dict(id=i, status="PASS") for i in ids])


def plan():
    return dict(result="PLAN_ONLY_NOT_EXECUTED", profileId="p0-current-p2-capacity-node24-v3",
                node="24.22.3", executionRuntime="24.19.0", sourceFiles=22, selectedCases=108,
                installedDependencies=False)


def transcript():
    return dict(scope="SIMULATED_TRANSCRIPT", cases=86, passed=True, nativeExecutions=0)


class ReceiptTests(unittest.TestCase):
    def test_plan_does_not_count_as_a_test_run(self):
        CHECKS["validate_plan"](plan())
        for field, wrong in (("result", "PASS"), ("profileId", "other"), ("executionRuntime", "24.20.0"),
                             ("sourceFiles", 22.0), ("selectedCases", 107), ("installedDependencies", 0)):
            with self.subTest(field=field), self.assertRaises(ValueError):
                CHECKS["validate_plan"]({**plan(), field: wrong})

    def test_exits_and_byte_limit_precede_receipt_admission(self):
        raw = b"{}" + b" " * (CHECKS["MAX_RECEIPT"] - 2)
        with patch.object(CHECKS["subprocess"], "Popen") as launch:
            child = launch.return_value.__enter__.return_value
            child.returncode = 0
            child.stdout = io.BytesIO(raw)
            self.assertEqual(CHECKS["receipt"](("selected",)), {})
            for value in (raw + b" ", b"", b"{}{}", b'{"k":1,"k":2}', b'{"a":NaN}', b'[]', b"\xff"):
                child.stdout = io.BytesIO(value)
                with self.assertRaises(ValueError):
                    CHECKS["receipt"](("selected",))
            child.stdout = io.BytesIO(b"{}")
            child.returncode = 1
            with self.assertRaisesRegex(ValueError, "exited"):
                CHECKS["receipt"](("selected",))

    def test_case_outcomes_and_counts(self):
        validate = CHECKS["validate_data"]
        for name, (minimum, _) in CHECKS["SUITES"].items():
            result = data(name)
            self.assertEqual(validate(name, result), minimum)
            rows = result["cases"]
            for change in (dict(qualification="other"), dict(passed=minimum + 1),
                           dict(passed=minimum - 1, cases=rows[:-1]), dict(cases=rows[:-1] + [rows[0]]),
                           dict(cases=rows[:-1] + [dict(rows[-1], id=" ")]),
                           dict(cases=rows[:-1] + [dict(rows[-1], status="SKIP")])):
                with self.subTest(suite=name, fields=list(change)), self.assertRaises(ValueError):
                    validate(name, {**result, **change})

    def test_zero_counters_must_be_explicit(self):
        for field in (*CHECKS["ZERO"], "pythonHarnessExecutions", "installedSDKOrCoreEvaluation"):
            result = data("provider")
            del result[field]
            for change in ({}, {field: False}, {field: 1}):
                with self.subTest(field=field, change=change), self.assertRaises(ValueError):
                    CHECKS["validate_data"]("provider", {**result, **change})

    def test_replacing_a_required_case_fails_even_with_the_same_pass_count(self):
        for name, required in CHECKS["REQUIRED"].items():
            for index in range(len(required)):
                result = data(name)
                result["cases"][index]["id"] = "unrelated"
                with self.subTest(name=name, index=index), self.assertRaises(ValueError):
                    CHECKS["validate_data"](name, result)

    def test_exchange_is_separate_from_javascript_data(self):
        self.assertEqual(CHECKS["validate_exchange"](transcript()), 86)
        for change in (dict(cases=85), dict(passed=1), dict(nativeExecutions=False),
                       dict(nativeExecutions=1), dict(scope="other"), dict(extra="other")):
            with self.subTest(change=change), self.assertRaises(ValueError):
                CHECKS["validate_exchange"]({**transcript(), **change})

    def test_exchange_rejects_skips_and_expected_failures(self):
        exchange = CHECKS["ROOT"] / "qualification" / "api-credit-linux-acceptance-exchange.behavior.py"
        for field in ("skipped", "expectedFailures"):
            result = Mock(testsRun=86, skipped=[], expectedFailures=[])
            result.wasSuccessful.return_value = True
            setattr(result, field, ["case"])
            with patch.object(unittest, "TextTestRunner") as runner, patch.object(sys, "stdout", io.StringIO()) as stdout:
                runner.return_value.run.return_value = result
                with self.assertRaises(SystemExit) as exit_status:
                    runpy.run_path(str(exchange), run_name="__main__")
                self.assertEqual(exit_status.exception.code, 1)
                self.assertIs(json.loads(stdout.getvalue())["passed"], False)

    def test_last_failure_withholds_the_entire_success_receipt(self):
        main = CHECKS["main"]
        results = [plan(), *(data(name) for name in CHECKS["SUITES"]), transcript()]
        with patch.object(sys, "argv", ["check"]), patch.object(sys, "stdout", io.StringIO()) as stdout:
            with patch.dict(main.__globals__, {"receipt": Mock(side_effect=[*results[:-1], {}])}):
                with self.assertRaisesRegex(SystemExit, "exchange failed"):
                    main()
                self.assertEqual(stdout.getvalue(), "")
            with patch.dict(main.__globals__, {"receipt": Mock(side_effect=results)}):
                main()
                report = json.loads(stdout.getvalue())
                self.assertEqual(report["dataCases"], 285)
                self.assertEqual(report["simulatedCases"], 86)
                self.assertEqual(report["productAcceptance"], "NOT_ESTABLISHED")


if __name__ == "__main__":
    unittest.main()
