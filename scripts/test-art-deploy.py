"""Offline fail-closed tests: no Cloudflare credentials or network."""
import importlib.util
import pathlib
import unittest

spec = importlib.util.spec_from_file_location("gate", pathlib.Path(__file__).with_name("verify-art-deploy.py"))
gate = importlib.util.module_from_spec(spec)
spec.loader.exec_module(gate)


class DeploymentGateTests(unittest.TestCase):
    def config(self):
        return {"name": gate.WORKER, "d1_databases": [{"binding": "DB", "database_id": gate.DB_ID, "database_name": gate.DB_NAME}]}

    def test_exact_target(self):
        gate.validate_config(self.config(), gate.ACCOUNT)

    def test_wrong_account_or_database_or_environment(self):
        with self.assertRaises(ValueError):
            gate.validate_config(self.config(), "incorrect")
        config = self.config()
        config["d1_databases"][0]["database_id"] = "incorrect"
        with self.assertRaises(ValueError):
            gate.validate_config(config, gate.ACCOUNT)
        config = self.config()
        config["env"] = {"other": {}}
        with self.assertRaises(ValueError):
            gate.validate_config(config, gate.ACCOUNT)

    def test_no_database_lookup_after_binding_mismatch(self):
        calls = []
        def get(path):
            calls.append(path)
            return {"bindings": [{"type": "d1", "name": "DB", "id": "incorrect"}]}
        with self.assertRaises(ValueError):
            gate.verify_remote(get)
        self.assertEqual(len(calls), 1)
        self.assertTrue(calls[0].endswith("/workers/scripts/" + gate.WORKER + "/settings"))

    def test_exact_remote_target(self):
        calls = []
        def get(path):
            calls.append(path)
            if path.endswith("/settings"):
                return {"bindings": [{"type": "d1", "name": "DB", "id": gate.DB_ID}]}
            return {"uuid": gate.DB_ID, "name": gate.DB_NAME}
        gate.verify_remote(get)
        self.assertEqual(calls, [f"/accounts/{gate.ACCOUNT}/workers/scripts/{gate.WORKER}/settings", f"/accounts/{gate.ACCOUNT}/d1/database/{gate.DB_ID}"])


if __name__ == "__main__":
    unittest.main()
