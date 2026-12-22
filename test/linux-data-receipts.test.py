"""Memory-only tests of Linux DATA receipt validation and exit handling."""

import io
import json
from pathlib import Path
import runpy
import subprocess
import sys
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch


CHECKS = runpy.run_path(str(Path(__file__).resolve().parents[1] / "scripts" / "test-linux-data.py"))
LINUX_CASES = sum(minimum for minimum, _ in CHECKS["SUITES"].values())
EXCHANGE_CASES = CHECKS["MIN_EXCHANGE_CASES"]
GRANT_SCOPES = {
    "original-grant-inspection": dict(operationalPorts="DECLARED_MEMORY_ONLY"),
    "issued-original-grant-admission": dict(
        storeSessionListenerAndProofPorts="DECLARED_DATA_ONLY",
        actualLocalAdmissionOwnerRecordedProviderAndReferenceLedger=True,
        activationMetadata="UNAUTHENTICATED_TRUSTED_RECORD_DATA",
        exhausted100UnitReplay=True, externalOwnerFencing="NOT_ESTABLISHED"),
    "active-original-results": dict(
        operationalPorts="DECLARED_MEMORY_ONLY", activationMetadata="SYNTHETIC_UNAUTHENTICATED",
        native100CallScenario="NOT_ESTABLISHED"),
}


def data(name):
    minimum, label = CHECKS["SUITES"][name]
    ids = sorted(CHECKS["REQUIRED"].get(name, ()))
    ids.extend(f"case-{i}" for i in range(minimum - len(ids)))
    row = dict.fromkeys(CHECKS["ZERO"], 0)
    if name == "ledger":
        row.update(fixtureProvenance="DECLARED_MEMORY_MODEL_AND_EXECUTION_CONTRACT",
                   LinuxAcceptance="NOT_ESTABLISHED", G1="OPEN", G2="OPEN")
    if name == "budget":
        row.update(fixtureProvenance="DECLARED_MEMORY_SPENDING_JOURNAL_AND_LEDGER",
                   LinuxAcceptance="NOT_ESTABLISHED", G1="OPEN", G2="OPEN")
    if name == "provider":
        row.update(pythonHarnessExecutions=0, installedSDKOrCoreEvaluation=0)
    if name == "recorded-funding":
        row.update(pairedStoresWithMemoryPortsOnly=True, nativeReopenAcceptance="NOT_ESTABLISHED")
    if name in GRANT_SCOPES:
        row.update(GRANT_SCOPES[name], payouts=0, modelStateReconstruction=True,
                   nativePersistence="NOT_ESTABLISHED", nativeFreshProcess="NOT_ESTABLISHED",
                   physicalRelease="NOT_ESTABLISHED", LinuxAcceptance="NOT_ESTABLISHED")
    if name == "expired-funding-history":
        row.update(ports="DECLARED_MEMORY_ONLY", G1G2="OPEN", payouts=0, nativePersistence="NOT_ESTABLISHED",
                   nativeFreshProcess="NOT_ESTABLISHED", physicalRelease="NOT_ESTABLISHED", LinuxAcceptance="NOT_ESTABLISHED")
    if name == "purchase-window":
        row.update(syntheticClock=True, payouts=0, nativeAcceptance="NOT_ESTABLISHED")
    if name == "operator-channel":
        row.update(actualBootstrapCoordinatorCodecChannelAndReferenceProduct=True,
                   declaredCredentialFundingGrantHistoryAndNativePortsOnly=True, referenceServiceRequests=100,
                   floorIsNecessaryNotSufficientForAcceptance=True, nativeAdaptersExecuted=False,
                   payouts=0, nativeHundredCallAcceptance="NOT_ESTABLISHED", fullG1="NOT_ESTABLISHED")
    if name == "response-provenance":
        row.update(actualProductLifecycleAndOriginalIntentByteContracts=True,
                   declaredMemoryHistoryFileFundingAndNativePortsOnly=True, nativeAdaptersExecuted=False,
                   payouts=0, nativePersistence="NOT_ESTABLISHED", fullG1="NOT_ESTABLISHED", fullG2="NOT_ESTABLISHED")
    return dict(row, qualification=label, passed=minimum, cases=[dict(id=i, status="PASS") for i in ids])


def plan():
    return dict(result="PLAN_ONLY_NOT_EXECUTED", profileId="p0-current-p2-capacity-node24-v3",
                node="24.22.3", executionRuntime="24.19.0", sourceFiles=22, selectedCases=108,
                installedDependencies=False)


def transcript():
    return dict(scope="SIMULATED_TRANSCRIPT", cases=EXCHANGE_CASES, passed=True, nativeExecutions=0)


def recovery_receipts():
    return [dict(file=path, success=True, counts=dict(
        tests=n, passed=n, failed=0, cancelled=0, skipped=0, todo=0)) for path, n in CHECKS["RECOVERY"].items()]


class IntegrationSourceTests(unittest.TestCase):
    # Exercise the real checkout helper with a declared commit and no Git I/O.
    source = r"""
git() {
    case "$1 $2" in
        "rev-parse HEAD") printf '%s\n' "$SOURCE_REVISION"; step=head ;;
        "cat-file commit") printf 'tree %s\nparent %s\nparent %s\n\nmessage\n' "$STUB_TREE" "$PR_BASE_REVISION" "$PR_HEAD_REVISION"; step=parents ;;
        "status --porcelain=v1") step=status ;;
        "rev-parse $SOURCE_REVISION^{tree}") printf '%s\n' "$STUB_TREE"; step=tree ;;
        *) return 2 ;;
    esac
    if [[ $step == "$failure" ]]; then return 17; fi
}
source scripts/test-offline-integration.sh source-tree
"""

    def checkout(self, tree, failure=""):
        return subprocess.run(
            ["/bin/bash", "--noprofile", "--norc", "-c", self.source],
            env=dict(PATH="/usr/bin:/bin", failure=failure, STUB_TREE=tree, VERIFY_PR_PARENTS="true",
                     SOURCE_REVISION="a" * 40, PR_BASE_REVISION="1" * 40, PR_HEAD_REVISION="2" * 40),
            cwd=CHECKS["ROOT"], capture_output=True, text=True, timeout=10,
        )

    def test_source_tree_requires_each_git_exit_even_after_matching_output(self):
        tree = "c" * 40
        for failure in ("", "head", "parents", "status", "tree"):
            with self.subTest(failure=failure):
                result = self.checkout(tree, failure)
                self.assertEqual(result.returncode == 0, not failure, result.stderr)
                self.assertEqual(result.stdout, "" if failure else tree + "\n")

    def test_source_tree_withholds_missing_or_malformed_tree_ids(self):
        for tree in ("", "a" * 39, "g" * 40, "a" * 40 + "\nextra"):
            with self.subTest(tree=tree):
                result = self.checkout(tree)
                self.assertNotEqual(result.returncode, 0)
                self.assertEqual(result.stdout, "")

    def test_hosted_node_version_requires_the_exit_and_the_exact_line(self):
        probe = r"""
node() { printf '%s' "$line"; return "$status"; }
source scripts/test-offline-integration.sh node-version
"""
        for line, status in (("v24.19.0\n", 0), ("v24.19.0\n", 17), ("v24.19.0", 0),
                             ("v24.19.0\n\n", 0), ("v24.22.3\n", 0)):
            result = subprocess.run(
                ["/bin/bash", "--noprofile", "--norc", "-c", probe],
                env=dict(PATH="/usr/bin:/bin", line=line, status=str(status)),
                cwd=CHECKS["ROOT"], capture_output=True, timeout=10,
            )
            self.assertEqual(result.returncode == 0, line == "v24.19.0\n" and status == 0, (line, status))


class PreparationShardTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        directory = CHECKS["ROOT"] / "qualification"
        cls.preparation = runpy.run_path(str(directory / "api-credit-linux-clean-preparation.behavior.py"))
        cls.suite = unittest.defaultTestLoader.loadTestsFromModule(SimpleNamespace(**cls.preparation))
        workflow = (CHECKS["ROOT"] / ".github/workflows/integration.yml").read_text()
        cls.jobs = {}
        job = None
        for line in workflow.split("\njobs:\n", 1)[1].splitlines():
            if line.startswith("  ") and not line.startswith("   ") and line.endswith(":"):
                job = line.strip()[:-1]
                if job in cls.jobs:
                    raise ValueError("Repeated integration job")
                cls.jobs[job] = []
            elif job is not None and line.strip():
                cls.jobs[job].append(line)

    def test_workflow_matrix_runs_every_preparation_case_once(self):
        job = self.jobs["preparation"]
        self.assertIn("    needs: offline", job)
        prefix = "        shard: "
        (matrix,) = [json.loads(row[len(prefix):]) for row in job if row.startswith(prefix)]
        shards = self.preparation["preparation_shards"](self.suite)
        self.assertEqual(matrix, list(range(1, len(shards) + 1)))
        self.assertIn('          SHARD: ${{ matrix.shard }}', job)
        self.assertIn('        run: python3 -I -S -B qualification/api-credit-linux-clean-preparation.behavior.py --shard "$SHARD"', job)
        cases = [case.id() for group in self.suite for case in group]
        selected = [case.id() for i in matrix for case in shards[i - 1]]
        self.assertCountEqual(selected, cases)
        self.assertEqual(len(selected), len(set(selected)))
        self.assertLessEqual(max(map(len, shards)) - min(map(len, shards)), 1)
        reordered = self.preparation["preparation_shards"](unittest.TestSuite(reversed(list(self.suite))))
        self.assertEqual(shards, reordered)

    def test_both_extensions_wait_for_all_preparation_jobs_on_the_offline_tree(self):
        self.assertEqual(set(self.jobs), {"offline", "preparation", "durable", "issued-interop"})
        self.assertIn("      tree: ${{ steps.source.outputs.tree }}", self.jobs["offline"])
        for name in ("durable", "issued-interop"):
            self.assertIn("    needs: [offline, preparation]", self.jobs[name])
            self.assertIn("      EXPECTED_TREE: ${{ needs.offline.outputs.tree }}", self.jobs[name])

    def test_issued_job_checks_installation_and_checkout_independently_after_failure(self):
        issued = "\n".join(self.jobs["issued-interop"])
        self.assertNotIn("continue-on-error:", issued)
        steps = issued.split("\n      - name: ")[1:]
        run, installation, checkout, confirmation = steps[-4:]
        self.assertIn("        id: source\n", steps[-6])
        self.assertIn("        id: stage\n", steps[-5])
        self.assertIn("        id: interop\n", run)
        self.assertIn('"${project[@]}" --verify "$DIRECTORY"', run)
        self.assertIn('test -n "$files" || exit 1', run)
        self.assertIn("        if: ${{ !cancelled() && steps.stage.outcome == 'success' }}", installation)
        self.assertIn("EXPECTED_SELECTION: ${{ steps.interop.outputs.selection }}", installation)
        self.assertIn('qualification/issued-x402-project.mjs --verify "$DIRECTORY"', installation)
        self.assertIn('${selection%% *} == "$EXPECTED_SELECTION" ]] || exit 1', installation)
        self.assertIn("        if: ${{ !cancelled() && steps.source.outcome == 'success' }}", checkout)
        self.assertIn("bash scripts/test-offline-integration.sh source-tree", checkout)
        self.assertIn('$tree == "$EXPECTED_TREE" ]] || exit 1', checkout)
        self.assertNotIn("issued-interop=pass", "\n".join(steps[:-1]))
        self.assertNotIn("        if:", confirmation)
        self.assertIn("issued-interop=pass", confirmation)

    def test_missing_and_duplicate_cases_or_invalid_shard_numbers_stop_before_execution(self):
        truncated = unittest.TestSuite([case for group in self.suite for case in group][:359])
        for suite in (truncated, unittest.TestSuite([self.suite, self.suite])):
            with self.assertRaises(ValueError):
                self.preparation["preparation_shards"](suite)
        for args in ([], ["0"], ["01"], ["5"], ["1", "2"], ["-1"]):
            with self.assertRaises(SystemExit):
                self.preparation["run_preparation_shard"](self.suite, args)

    def test_skipped_incomplete_or_failed_preparation_cannot_pass_a_shard(self):
        count = len(self.preparation["preparation_shards"](self.suite)[0])
        for field, value in (("skipped", [1]), ("expectedFailures", [1]), ("testsRun", count - 1),
                             ("failures", [1]), ("errors", [1]), ("unexpectedSuccesses", [1])):
            result = unittest.TestResult()
            result.testsRun = count
            setattr(result, field, value)
            with self.subTest(field=field), patch.object(unittest.TextTestRunner, "run", return_value=result):
                self.assertEqual(self.preparation["run_preparation_shard"](self.suite, ["1"]), 1)


class ReceiptTests(unittest.TestCase):
    def test_suite_listing_matches_the_launches_and_separates_source_only_inputs(self):
        main = CHECKS["main"]
        out = io.StringIO()
        with patch.object(sys, "argv", ["check", "--list-suites"]), patch.object(sys, "stdout", out), \
                patch.object(subprocess, "Popen") as launch:
            main()
        launch.assert_not_called()
        header, *lines = out.getvalue().splitlines()
        self.assertEqual(header, "selection\tminimum_cases\tpath")
        rows = [line.split("\t") for line in lines]
        self.assertEqual(len({path for _, _, path in rows}), len(rows))
        self.assertTrue(all((CHECKS["ROOT"] / path).is_file() for _, _, path in rows))
        run = Mock(side_effect=[*recovery_receipts(), transcript(), *(data(k) for k in CHECKS["SUITES"])])
        with patch.dict(main.__globals__, receipt=run):
            CHECKS["run_group"](True, True)
            CHECKS["run_group"](False, False)
        entries = [call.args[0][-1] for call in run.call_args_list]
        expected = {"recovery": CHECKS["RECOVERY"],
                    "simulated-exchange": {CHECKS["EXCHANGE"]: EXCHANGE_CASES},
                    "linux-data": {CHECKS["linux_entry"](k): v[0] for k, v in CHECKS["SUITES"].items()}}
        self.assertCountEqual(entries, [path for kind, _, path in rows if kind != "source-only"])
        for group, selection in expected.items():
            self.assertEqual({path: int(n) for kind, n, path in rows if kind == group}, selection)
        linker = next(call.args[0] for call in run.call_args_list if call.args[0][-1] == CHECKS["PACKAGE_LINK"])
        sources = [(n, path) for kind, n, path in rows if kind == "source-only"]
        self.assertEqual(len(sources), 8)
        for minimum, path in sources:
            self.assertEqual(minimum, "")
            self.assertIn("--allow-fs-read=" + path, linker)
            self.assertNotIn(path, entries)

    def test_suite_listing_cannot_be_combined_with_execution(self):
        with patch.object(sys, "argv", ["check", "--list-suites", "--integration"]), \
                patch.object(subprocess, "Popen") as launch, self.assertRaises(SystemExit):
            CHECKS["main"]()
        launch.assert_not_called()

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

    def test_ledger_and_budget_require_memory_evidence_and_open_product_gates(self):
        for name in ("ledger", "budget"):
            for field in ("fixtureProvenance", "LinuxAcceptance", "G1", "G2"):
                result = data(name)
                del result[field]
                for change in ({}, {field: "PASS"}):
                    with self.subTest(name=name, field=field, change=change), self.assertRaises(ValueError):
                        CHECKS["validate_data"](name, {**result, **change})

    def test_recorded_funding_requires_paired_memory_stores_and_no_native_claim(self):
        name = "recorded-funding"
        for field, wrong in (("pairedStoresWithMemoryPortsOnly", 1), ("nativeReopenAcceptance", "PASS")):
            result = data(name)
            del result[field]
            for change in ({}, {field: wrong}):
                with self.subTest(field=field, change=change), self.assertRaises(ValueError):
                    CHECKS["validate_data"](name, {**result, **change})

    def test_original_grant_receipts_require_memory_ports_and_no_native_claims(self):
        common = ("payouts", "modelStateReconstruction", "nativePersistence", "nativeFreshProcess",
                  "physicalRelease", "LinuxAcceptance")
        for name, scope in GRANT_SCOPES.items():
            for field in (*common, *scope):
                result = data(name)
                expected = result.pop(field)
                wrong = {bool: 1, int: False, str: "PASS"}[type(expected)]
                for change in ({}, {field: wrong}):
                    with self.subTest(name=name, field=field, change=change), self.assertRaises(ValueError):
                        CHECKS["validate_data"](name, {**result, **change})

    def test_expired_funding_history_requires_memory_ports_and_open_gates(self):
        name = "expired-funding-history"
        for field in ("ports", "G1G2", "payouts", "nativePersistence", "nativeFreshProcess", "physicalRelease", "LinuxAcceptance"):
            result = data(name)
            del result[field]
            for change in ({}, {field: 1 if field == "payouts" else "PASS"}):
                with self.subTest(field=field, change=change), self.assertRaises(ValueError):
                    CHECKS["validate_data"](name, {**result, **change})

    def test_purchase_window_requires_a_synthetic_clock_and_no_native_claim(self):
        name = "purchase-window"
        for field, wrong in (("syntheticClock", 1), ("payouts", 1), ("nativeAcceptance", "PASS")):
            result = data(name)
            del result[field]
            for change in ({}, {field: wrong}):
                with self.subTest(field=field, change=change), self.assertRaises(ValueError):
                    CHECKS["validate_data"](name, {**result, **change})

    def test_operator_channel_requires_bounded_reference_work_only(self):
        name = "operator-channel"
        for field, wrong in (("actualBootstrapCoordinatorCodecChannelAndReferenceProduct", False),
                             ("declaredCredentialFundingGrantHistoryAndNativePortsOnly", 1),
                             ("floorIsNecessaryNotSufficientForAcceptance", False),
                             ("referenceServiceRequests", 99), ("referenceServiceRequests", 100.0),
                             ("nativeAdaptersExecuted", 0), ("payouts", 1), ("nativeHundredCallAcceptance", "PASS"),
                             ("fullG1", "PASS")):
            result = data(name)
            del result[field]
            for change in ({}, {field: wrong}):
                with self.subTest(field=field, change=change), self.assertRaises(ValueError):
                    CHECKS["validate_data"](name, {**result, **change})

    def test_response_provenance_requires_explicit_memory_only_scope(self):
        name = "response-provenance"
        for field, wrong in (("actualProductLifecycleAndOriginalIntentByteContracts", 1),
                             ("declaredMemoryHistoryFileFundingAndNativePortsOnly", False),
                             ("nativeAdaptersExecuted", 0), ("payouts", False), ("payouts", 1),
                             ("nativePersistence", "PASS"), ("fullG1", "PASS"), ("fullG2", "PASS")):
            result = data(name)
            del result[field]
            for change in ({}, {field: wrong}):
                with self.subTest(field=field, change=change), self.assertRaises(ValueError):
                    CHECKS["validate_data"](name, {**result, **change})

    def test_replacement_of_missing_row_case_withholds_the_linux_summary(self):
        main = CHECKS["main"]
        results = {name: data(name) for name in CHECKS["SUITES"]}
        case = next(row for row in results["response-provenance"]["cases"]
                    if row["id"] == "response-provenance-missing-row-after-replay-cannot-resubmit")
        case["id"] = "unrelated"
        run = Mock(side_effect=[plan(), *results.values()])
        with (patch.object(sys, "argv", ["check", "--javascript-only"]),
              patch.object(sys, "stdout", io.StringIO()) as out, patch.dict(main.__globals__, {"receipt": run})):
            with self.assertRaisesRegex(SystemExit, "response-provenance failed .*missing required case"):
                main()
            self.assertEqual(out.getvalue(), "")
            self.assertEqual(run.call_args.args[0],
                             (*CHECKS["NODE"], "qualification/recorded-response-provenance.behavior.mjs"))

    def test_recovery_selection_keeps_both_existing_and_model_coverage(self):
        suites = CHECKS["RECOVERY"]
        self.assertGreaterEqual(suites["test/service-credit-demo-source.test.js"], 9)
        models = {path for path in suites if path.startswith("test/service-credit-model")}
        for group, files, cases in ((models, 6, 161), (suites.keys() - models, 16, 342)):
            self.assertGreaterEqual(len(group), files)
            self.assertGreaterEqual(sum(suites[path] for path in group), cases)

    def test_recovery_counts_are_required_per_file(self):
        validate = CHECKS["validate_recovery"]
        path, minimum = next(iter(CHECKS["RECOVERY"].items()))
        counts = dict(tests=minimum, passed=minimum, failed=0, cancelled=0, skipped=0, todo=0)
        result = dict(file=path, success=True, counts=counts)
        self.assertEqual(validate(path, result), minimum)
        for change in (dict(file="other"), dict(success=1), dict(success=False), dict(counts=None)):
            with self.subTest(change=change), self.assertRaises(ValueError):
                validate(path, {**result, **change})
        for field in counts:
            with self.subTest(missing=field), self.assertRaises(ValueError):
                validate(path, dict(result, counts={k: v for k, v in counts.items() if k != field}))
            for value in (False, counts[field] + 1):
                with self.subTest(field=field, value=value), self.assertRaises(ValueError):
                    validate(path, dict(result, counts={**counts, field: value}))
        with self.assertRaises(ValueError):
            validate(path, dict(result, counts=dict(counts, tests=minimum - 1, passed=minimum - 1)))

    def test_execution_history_requires_the_standalone_cases_without_child_access(self):
        suite = "qualification/service-credit-execution-contract.cases.mjs"
        self.assertEqual(CHECKS["RECOVERY"][suite], 39)
        self.assertNotIn("test/service-credit-execution-contract.test.js", CHECKS["RECOVERY"])
        run = Mock(side_effect=recovery_receipts())
        group = CHECKS["run_group"]
        with patch.dict(group.__globals__, {"receipt": run}):
            group(True, False)
        command, = [call.args[0] for call in run.call_args_list if call.args[0][-1] == suite]
        self.assertIn("--permission", command)
        self.assertNotIn("--allow-child-process", command)

    def test_recovery_runs_each_selected_file_once_and_withholds_partial_results(self):
        main, suites = CHECKS["main"], CHECKS["RECOVERY"]
        link_suite = "qualification/full-package-link.behavior.mjs"
        cli_suite = "test/issued-provider-cli-admission.test.mjs"
        for suite, before, current in ((cli_suite, 26, 27), (CHECKS["SPENDING_OWNER"], 10, 11),
                                       (CHECKS["OBSERVER_OWNER"], 4, 5), (CHECKS["JOURNAL_OWNER"], 3, 4),
                                       (CHECKS["JOURNAL_REVISION"], 5, 6), (link_suite, 54, 59),
                                       ("test/issued-x402-project.test.mjs", 41, 44),
                                       ("test/issued-x402-bridge.test.mjs", 4, 7)):
            self.assertEqual(suites[suite], current)
            for count in sorted({before, current - 1}):
                with self.subTest(suite=suite, count=count):
                    previous = next(item for item in recovery_receipts() if item["file"] == suite)
                    previous["counts"].update(tests=count, passed=count)
                    with self.assertRaisesRegex(ValueError, "incomplete recovery test count"):
                        CHECKS["validate_recovery"](suite, previous)
        results = [plan(), *recovery_receipts()]
        with patch.object(sys, "argv", ["check", "--recovery-contracts"]), patch.object(sys, "stdout", io.StringIO()) as out:
            with patch.dict(main.__globals__, {"receipt": Mock(side_effect=[*results[:-1], results[1]])}):
                with self.assertRaisesRegex(SystemExit, "wrong or unsuccessful"):
                    main()
                self.assertEqual(out.getvalue(), "")
            run = Mock(side_effect=results)
            with patch.dict(main.__globals__, {"receipt": run}):
                main()
            commands = [call.args[0] for call in run.call_args_list[1:]]
            self.assertEqual([cmd[-1] for cmd in commands], list(suites))
            for cmd in commands:
                self.assertIn("--no-experimental-sqlite", cmd)
                self.assertIn("--permission", cmd)
                self.assertIn("--no-addons", cmd)
                self.assertIn("--allow-fs-read=" + cmd[-1], cmd)
                source = cmd[-1] == "test/service-credit-demo-source.test.js"
                linker = cmd[-1] == link_suite
                for flag in CHECKS["SOURCE_OPTIONS"]:
                    self.assertEqual(flag in cmd, source or cmd[-1] == "test/issued-x402-project.test.mjs"
                                     or (linker and flag in CHECKS["LINK_OPTIONS"])
                                     or (cmd[-1] in (cli_suite, CHECKS["SPENDING_OWNER"], CHECKS["OBSERVER_OWNER"],
                                                       CHECKS["JOURNAL_OWNER"], CHECKS["JOURNAL_REVISION"])
                                         and flag == "--experimental-vm-modules"))
                if linker:
                    self.assertIn("--experimental-vm-modules", cmd)
                    self.assertNotIn("--allow-fs-read=test/helpers/service-credit-source-boundaries.js", cmd)
                self.assertNotIn("--allow-fs-read=test", cmd)
                self.assertEqual([flag for flag in cmd if flag.startswith("--allow-fs-read=.github")],
                                 ["--allow-fs-read=.github/workflows/package-smoke.yml"]
                                 if cmd[-1] == CHECKS["ISSUED_PROJECT"] else [])
                self.assertEqual(len(set(CHECKS["SUITE_SOURCES"])), 8)
                for flag in CHECKS["SUITE_SOURCES"]:
                    self.assertEqual(flag in cmd, linker)
                    self.assertNotIn(flag.split("=", 1)[1], suites)
                for flag in CHECKS["DEMO_REFERENCES"]:
                    self.assertEqual(flag in cmd, source)
                self.assertFalse(any(flag.startswith(("--allow-child-process", "--allow-fs-write"))
                                     for flag in cmd))
                self.assertIn("--test-reporter=./" + CHECKS["REPORTER"], cmd)
            report = json.loads(out.getvalue())
            self.assertEqual(report["scope"], "RECOVERY_CONTRACTS_DATA")
            self.assertEqual(report["suites"], suites)
            self.assertEqual(report["dataCases"], sum(suites.values()))
            self.assertNotIn("simulatedCases", report)
            self.assertEqual(report["productAcceptance"], "NOT_ESTABLISHED")

    def test_integration_groups_share_one_simulated_exchange(self):
        main = CHECKS["main"]
        recovery = recovery_receipts()
        # A suite can grow beyond its minimum. Report the actual passes.
        recovery[0]["counts"]["tests"] += 1
        recovery[0]["counts"]["passed"] += 1
        passed = sum(row["counts"]["passed"] for row in recovery)
        for args, results, cases, simulated in (
                (["--recovery-contracts", "--with-exchange"], [*recovery, transcript()], passed, EXCHANGE_CASES),
                (["--javascript-only"], [data(name) for name in CHECKS["SUITES"]], LINUX_CASES, None)):
            run = Mock(side_effect=[plan(), *results])
            with self.subTest(args=args), patch.object(sys, "argv", ["check", *args]), \
                    patch.object(sys, "stdout", io.StringIO()) as out, patch.dict(main.__globals__, {"receipt": run}):
                main()
                report = json.loads(out.getvalue())
                self.assertEqual(report["dataCases"], cases)
                self.assertEqual(report.get("simulatedCases"), simulated)
                if simulated is None:
                    self.assertEqual(report["suites"]["ledger"], 62)
                    self.assertEqual(report["suites"]["recorded-funding"], 105)
                    self.assertEqual(report["suites"]["recorded-result"], 110)
                    self.assertEqual(report["suites"]["expired-funding-history"], 28)
                    self.assertEqual(report["suites"]["response-provenance"], 108)
                    self.assertEqual(report["suites"]["purchase-window"], 44)
                    self.assertEqual(report["suites"]["provider"], 75)
                    self.assertEqual(report["suites"]["operator-channel"], 90)
                    paths = [call.args[0][-1] for call in run.call_args_list]
                    for name, minimum in (("original-grant-inspection", 22), ("issued-original-grant-admission", 28),
                                          ("active-original-results", 25)):
                        self.assertEqual(report["suites"][name], minimum)
                        self.assertEqual(paths.count(f"qualification/{name}.behavior.mjs"), 1)
                    self.assertEqual(paths.count("qualification/recorded-response-provenance.behavior.mjs"), 1)
                    self.assertEqual(paths.count("qualification/api-credit-recorded-result-inspection.behavior.mjs"), 1)
                    self.assertEqual(paths.count("qualification/api-credit-recorded-funding.behavior.mjs"), 1)
                    self.assertEqual(paths.count("qualification/expired-funding-history.behavior.mjs"), 1)
                    self.assertEqual(paths.count("qualification/api-credit-linux-purchase-window.behavior.mjs"), 1)
                self.assertEqual(run.call_count, len(results) + 1)
                self.assertEqual(report["nativeExecutions"], 0)

    def integration_inputs(self):
        common = dict(matchedInputs=252, attemptedInputs=252, sourceSetSha256="b" * 64,
                      applicationProgramsExecuted=0, packageSourceFilesRead=0, filesWritten=0,
                      productAcceptance="NOT_ESTABLISHED")
        candidate = dict(common, status="CANDIDATE_INPUTS_MATCH", templateManifestSha256="c" * 64,
                         templateCommit="a" * 40, sourceBaseline="a" * 40, publicationRefreshRequired=False)
        published = dict(common, baselineStatus="BASELINE_INPUTS_MATCH", observationStatus="OBSERVATION_INPUTS_MATCH",
                         sourceBaseline="e" * 40, observationCommit="a" * 40, profileSha256="c" * 64)
        return [candidate, published, plan(), *recovery_receipts(), transcript(), *(data(name) for name in CHECKS["SUITES"])]

    def run_integration(self, rows, *, fail=None, trees=None):
        main = CHECKS["main"]
        environment = dict(SOURCE_REVISION="a" * 40, VERIFY_PR_PARENTS="true",
                           PR_BASE_REVISION="1" * 40, PR_HEAD_REVISION="2" * 40)
        tree = Mock(side_effect=trees, return_value="d" * 40)
        run = Mock(side_effect=rows)
        with (patch.object(sys, "argv", ["check", "--integration"]),
              patch.dict(CHECKS["os"].environ, environment),
              patch.object(sys, "stdout", io.StringIO()) as out,
              patch.dict(main.__globals__, {"receipt": run, "selected_tree": tree})):
            if fail:
                with self.assertRaisesRegex(SystemExit, fail):
                    main()
                self.assertEqual(out.getvalue(), "")
            else:
                main()
        return run, out.getvalue()

    def test_integration_checks_the_selected_commit_and_runs_both_groups_once(self):
        rows = self.integration_inputs()
        run, output = self.run_integration(rows)
        commands = [call.args[0] for call in run.call_args_list]
        self.assertEqual(commands[0][-2:], ("--check-candidate", "a" * 40))
        self.assertEqual(commands[1], (*commands[0][:-2], "a" * 40))
        self.assertEqual(len(commands), len(rows))
        self.assertEqual(sum(cmd[-1].endswith("acceptance-exchange.behavior.py") for cmd in commands), 1)
        result = json.loads(output)
        self.assertEqual(result["scope"], "OFFLINE_INTEGRATION")
        self.assertEqual(result["source"], dict(revision="a" * 40, tree="d" * 40, sourceBaseline="e" * 40,
                         parents=["1" * 40, "2" * 40],
                         observationSha256="c" * 64, sourceSetSha256="b" * 64, matchedInputs=252))
        self.assertEqual(result["recovery"]["dataCases"], sum(CHECKS["RECOVERY"].values()))
        self.assertEqual(result["recovery"]["simulatedCases"], EXCHANGE_CASES)
        self.assertEqual(result["linux"]["dataCases"], LINUX_CASES)
        self.assertNotIn("simulatedCases", result["linux"])
        self.assertEqual(result["nativeExecutions"], 0)
        self.assertEqual(result["productAcceptance"], "NOT_ESTABLISHED")

    def test_an_extra_pass_in_another_suite_cannot_replace_a_model_case(self):
        rows = self.integration_inputs()
        files = {row["file"]: row["counts"] for row in rows if "file" in row}
        model = "test/service-credit-model.test.js"
        self.assertGreaterEqual(files[model]["tests"], 152)
        for field in ("tests", "passed"):
            files["test/sqlite-database-open-state.test.mjs"][field] += 1
            files[model][field] -= 1
        run, _ = self.run_integration(rows, fail="service-credit-model.*incomplete recovery test count")
        self.assertEqual(run.call_args.args[0][-1], model)

    def test_integration_refuses_a_stale_observation_before_any_data_suite(self):
        for index, change in (
                (0, dict(templateCommit="f" * 40)), (0, dict(publicationRefreshRequired=True)),
                (1, dict(observationCommit="f" * 40)), (1, dict(observationStatus="NOT_CHECKED")),
                (1, dict(baselineStatus="SOURCE_DRIFT")), (1, dict(matchedInputs=251)),
                (1, dict(sourceBaseline="HEAD")), (1, dict(filesWritten=1)), (1, dict(applicationProgramsExecuted=False)),
                (1, dict(profileSha256="f" * 64)), (1, dict(sourceSetSha256="f" * 64))):
            with self.subTest(index=index, change=change):
                rows = self.integration_inputs()
                rows[index].update(change)
                run, _ = self.run_integration(rows, fail="source-observation failed")
                self.assertEqual(run.call_count, index + 1)

    def test_integration_stops_on_checkout_change_between_or_after_groups(self):
        for boundary, expected in ((1, 3), (2, 4 + len(CHECKS["RECOVERY"])), (3, len(self.integration_inputs()))):
            with self.subTest(boundary=boundary):
                run, _ = self.run_integration(self.integration_inputs(), fail="source-tree failed",
                                              trees=["d" * 40] * boundary + ["e" * 40])
                self.assertEqual(run.call_count, expected)

    def test_integration_withholds_recovery_if_the_last_linux_suite_fails(self):
        rows = self.integration_inputs()
        rows[-1]["passed"] = 0
        self.run_integration(rows, fail="offer-refusal failed")

    def test_invalid_combinations_stop_before_any_suite(self):
        main = CHECKS["main"]
        for args in (["--integration", "--with-exchange"], ["--with-exchange"], ["--javascript-only", "--recovery-contracts"],
                     ["--recovery-contracts", "--with-exchange", "extra"]):
            run = Mock()
            with self.subTest(args=args), patch.object(sys, "argv", ["check", *args]), \
                    patch.dict(main.__globals__, {"receipt": run}):
                with self.assertRaises(SystemExit):
                    main()
                run.assert_not_called()

    def test_exchange_is_separate_from_javascript_data(self):
        self.assertGreaterEqual(EXCHANGE_CASES, 261)
        self.assertEqual(CHECKS["validate_exchange"](transcript()), EXCHANGE_CASES)
        for change in (dict(cases=256), dict(cases=EXCHANGE_CASES - 1), dict(passed=1), dict(nativeExecutions=False),
                       dict(nativeExecutions=1), dict(scope="other"), dict(extra="other")):
            with self.subTest(change=change), self.assertRaises(ValueError):
                CHECKS["validate_exchange"]({**transcript(), **change})

    def test_exchange_rejects_skips_and_expected_failures(self):
        exchange = CHECKS["ROOT"] / "qualification" / "api-credit-linux-acceptance-exchange.behavior.py"
        for field in ("skipped", "expectedFailures"):
            result = Mock(testsRun=EXCHANGE_CASES, skipped=[], expectedFailures=[])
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
                self.assertEqual(report["dataCases"], LINUX_CASES)
                self.assertEqual(report["simulatedCases"], EXCHANGE_CASES)
                self.assertEqual(report["productAcceptance"], "NOT_ESTABLISHED")


if __name__ == "__main__":
    unittest.main()
