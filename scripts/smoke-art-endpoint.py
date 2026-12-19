"""Read-only endpoint smoke checks. Run only after verifying the exact ART binding."""
import json
import subprocess

BASE = "https://art-content-planner-api.plantcare-tami.workers.dev"
RESOURCE = BASE + "/mcp"


def fetch(path):
    raw = subprocess.check_output(["curl", "--fail", "--silent", "--show-error", "--max-time", "20", BASE + path])
    return json.loads(raw)


health = fetch("/health")
assert health["ok"] and health["database"]
resource = fetch("/.well-known/oauth-protected-resource/mcp")
assert resource["resource"] == RESOURCE and BASE in resource["authorization_servers"]
server = fetch("/.well-known/oauth-authorization-server")
assert server["issuer"] == BASE and "S256" in server["code_challenge_methods_supported"]
assert server["registration_endpoint"] == BASE + "/oauth/register"
payload = json.dumps({
    "jsonrpc": "2.0", "id": 1, "method": "initialize",
    "params": {"protocolVersion": "2025-11-25", "capabilities": {},
               "clientInfo": {"name": "acp-deployment-smoke", "version": "1.0"}}
})
result = subprocess.run(["curl", "--silent", "--show-error", "--max-time", "20",
    "-D", "-", "-o", "/dev/null", "-w", "%{http_code}",
    "-H", "Content-Type: application/json", "-H", "Accept: application/json, text/event-stream",
    "--data-binary", "@-", RESOURCE], input=payload, text=True, capture_output=True, check=True)
assert result.stdout.rstrip().endswith("401")
assert "www-authenticate: bearer" in result.stdout.lower()
assert "/.well-known/oauth-protected-resource/mcp" in result.stdout
print("ART health, OAuth discovery, PKCE metadata and anonymous MCP rejection passed")
