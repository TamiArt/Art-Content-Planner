"""Chromium regression: login POST -> OAuth GET callback across origins.

Only synthetic credentials, local SQLite and loopback HTTP servers are used.
Run after npm ci and playwright install chromium.
"""
import base64
import hashlib
import json
import os
import secrets
import subprocess
from urllib.parse import parse_qs, urlencode, urlsplit

from playwright.sync_api import sync_playwright

EMAIL = "browser-fixture@example.invalid"
PASSWORD = "synthetic-browser-test-password"


def run_flow(browser, config, *, javascript_enabled):
    context = browser.new_context(java_script_enabled=javascript_enabled)
    page = context.new_page()
    try:
        issuer = config["issuer"]
        redirect_uri = config["redirectUri"]
        resource = issuer + "/mcp"
        state = secrets.token_urlsafe(16)
        verifier = secrets.token_urlsafe(48)
        challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).decode().rstrip("=")
        registration = page.request.post(issuer + "/oauth/register", data={
            "client_name": "Synthetic browser client",
            "redirect_uris": [redirect_uri],
            "grant_types": ["authorization_code", "refresh_token"],
            "response_types": ["code"],
            "token_endpoint_auth_method": "none",
        })
        assert registration.status == 201
        client = registration.json()["client_id"]
        params = {
            "response_type": "code", "client_id": client, "redirect_uri": redirect_uri,
            "state": state, "resource": resource, "scope": "planner:read planner:write offline_access",
            "code_challenge": challenge, "code_challenge_method": "S256",
        }
        csp_errors = []
        page.on("console", lambda msg: csp_errors.append(msg.text)
                if msg.type == "error" and ("Content Security Policy" in msg.text or "form-action" in msg.text)
                else None)

        response = page.goto(issuer + "/oauth/authorize?" + urlencode(params))
        assert response.status == 200
        assert "form-action 'self'" in response.headers["content-security-policy"]

        if javascript_enabled:
            # Wrong password stays within the authorization form.
            page.locator('input[name=email]').fill(EMAIL)
            page.locator('input[name=password]').fill("wrong-synthetic-password")
            page.locator('input[name=consent]').check()
            page.get_by_role("button", name="Войти и разрешить доступ").click()
            page.get_by_role("alert").wait_for()
            assert "Не удалось войти" in page.get_by_role("alert").inner_text()
            assert page.url.startswith(issuer + "/oauth/authorize")

        posted = []
        page.on("request", lambda request: posted.append((request.method, request.url))
                if request.is_navigation_request() else None)
        page.locator('input[name=email]').fill(EMAIL)
        page.locator('input[name=password]').fill(PASSWORD)
        page.locator('input[name=consent]').check()
        with page.expect_response(lambda response: response.url == issuer + "/oauth/authorize"
                                  and response.request.method == "POST") as posted_response:
            page.get_by_role("button", name="Войти и разрешить доступ").click()
        assert posted_response.value.status == 200, "Form submission must finish on the authorization origin"
        assert "form-action 'none'" in posted_response.value.headers["content-security-policy"]

        if not javascript_enabled:
            page.get_by_role("link", name="Продолжить").click()

        page.wait_for_url(redirect_uri + "&**", timeout=10_000)
        callback = urlsplit(page.url)
        assert callback.scheme + "://" + callback.netloc != issuer
        query = parse_qs(callback.query)
        assert query["source"] == ["browser-test"]
        assert query["state"] == [state]
        assert query["iss"] == [issuer]
        assert set(query) == {"source", "code", "state", "iss"}
        assert EMAIL not in page.url and PASSWORD not in page.url
        received = json.loads(page.locator("body").inner_text())
        assert received == {"method": "GET", "bodyBytes": 0, "referer": None}
        assert all(url.startswith(issuer + "/") for method, url in posted if method == "POST")
        assert not csp_errors, csp_errors

        exchange = page.request.post(issuer + "/oauth/token", form={
            "grant_type": "authorization_code", "client_id": client, "code": query["code"][0],
            "redirect_uri": redirect_uri, "code_verifier": verifier, "resource": resource,
        })
        assert exchange.status == 200, "Browser callback code must be usable with PKCE"
        assert exchange.json()["token_type"] == "Bearer"
        print(f"OAuth browser callback PASS (JavaScript {javascript_enabled}); no password or form body sent to client")
    finally:
        context.close()


def main():
    server = subprocess.Popen(
        ["node", "scripts/oauth-browser-fixture.mjs"],
        stdout=subprocess.PIPE, text=True,
    )
    try:
        config = json.loads(server.stdout.readline())
        with sync_playwright() as playwright:
            options = {"headless": True}
            if os.environ.get("ACP_TEST_CHROMIUM_PATH"):
                options["executable_path"] = os.environ["ACP_TEST_CHROMIUM_PATH"]
                options["args"] = ["--no-sandbox"]
            browser = playwright.chromium.launch(**options)
            try:
                for enabled in [True, False]:
                    run_flow(browser, config, javascript_enabled=enabled)
            finally:
                browser.close()
    finally:
        server.terminate()
        server.wait(timeout=10)


if __name__ == "__main__":
    main()
