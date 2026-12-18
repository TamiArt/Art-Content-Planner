"""Fail closed before/after ART Worker deployment. No account-wide resource discovery."""
import json
import os
import sys
import tomllib
from pathlib import Path
from urllib.request import Request, urlopen

ACCOUNT = "1055f3d6bec0a23df877a926d829209e"
WORKER = "art-content-planner-api"
DB_NAME = "art-content-planner-db"
DB_ID = "841f3c34-3c3e-4dab-87b8-adb1f4e88983"
API = "https://api.cloudflare.com/client/v4"


def require(condition, message):
    if not condition:
        raise ValueError(message)


def validate_config(config, account):
    require(account == ACCOUNT, "Unexpected or missing CLOUDFLARE_ACCOUNT_ID")
    require(config.get("name") == WORKER, "Unexpected Worker")
    require(config.get("account_id", ACCOUNT) == ACCOUNT, "Unexpected Wrangler account")
    require(not config.get("env"), "Environment overrides are not allowed in this deployment")
    databases = config.get("d1_databases", [])
    require(len(databases) == 1, "Expected exactly one D1 binding")
    db = databases[0]
    require(db.get("binding") == "DB" and db.get("database_id") == DB_ID
            and db.get("database_name") == DB_NAME, "Unexpected configured D1 target")


def verify_remote(get):
    prefix = f"/accounts/{ACCOUNT}"
    settings = get(f"{prefix}/workers/scripts/{WORKER}/settings")
    bindings = [b for b in settings.get("bindings", []) if b.get("type") == "d1" or b.get("name") == "DB"]
    require(len(bindings) == 1, "Expected exactly one live D1 binding")
    binding = bindings[0]
    require(binding.get("type") == "d1" and binding.get("name") == "DB"
            and (binding.get("id") or binding.get("database_id")) == DB_ID,
            "Live Worker D1 binding mismatch")
    # Only query the exact D1 UUID after verifying the Worker binding.
    db = get(f"{prefix}/d1/database/{DB_ID}")
    require(db.get("uuid") == DB_ID and db.get("name") == DB_NAME, "Live D1 identity mismatch")


def main():
    try:
        account = os.environ.get("CLOUDFLARE_ACCOUNT_ID", "")
        token = os.environ.get("CLOUDFLARE_API_TOKEN", "")
        require(bool(token), "Missing CLOUDFLARE_API_TOKEN")
        config = tomllib.loads(Path("worker/wrangler.toml").read_text(encoding="utf-8"))
        validate_config(config, account)

        def get(path):
            request = Request(API + path, headers={"Authorization": "Bearer " + token})
            with urlopen(request, timeout=20) as response:
                body = json.load(response)
            require(body.get("success") is True, "Cloudflare API rejected target verification")
            return body["result"]

        verify_remote(get)
    except Exception as error:
        # Do not print raw responses, environment values, or credentials.
        message = str(error) if isinstance(error, ValueError) and not isinstance(error, json.JSONDecodeError) else type(error).__name__
        print(f"::error::ART deployment verification failed: {message}", file=sys.stderr)
        return 1
    print(f"Verified {WORKER} / DB / {DB_NAME} / {DB_ID}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
