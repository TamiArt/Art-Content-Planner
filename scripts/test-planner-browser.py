"""Real Chromium, production bundle, actual Worker, local in-memory database only."""
import base64
import json
import os
import subprocess
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

PNG = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEUlEQVR4nGP4z8AARGDiPwMAHfAD/aAzCYkAAAAASUVORK5CYII=")

WEB_PNG = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAMAAAACCAIAAAASFvFNAAAAFUlEQVR4nGPUSj7JwMDAwMDAxAADABepAVrKDCQXAAAAAElFTkSuQmCC")

def run(browser, origin):
    ctx=browser.new_context(viewport={"width":1440,"height":1000})
    page=ctx.new_page()
    errors=[]
    page.on("pageerror", lambda err: errors.append(str(err)))
    # Unneeded external assets are blocked; all API requests reach the local Worker.
    page.route("**/*", lambda route: route.continue_() if route.request.url.startswith(origin) or route.request.url.startswith("data:") else route.abort())
    page.on("dialog", lambda dialog: dialog.accept())
    def snapshot():
        response=ctx.request.get(origin+"/api/sync")
        assert response.ok, response.status
        return response.json()
    def wait_saved(predicate):
        for _ in range(45):
            result=snapshot()["data"]
            if result and predicate(result):
                return result
            page.wait_for_timeout(200)
        raise AssertionError("Snapshot did not reach expected state")
    page.goto(origin)
    page.get_by_role("button",name="Нет аккаунта? Зарегистрироваться").click()
    page.locator("input[type=email]").fill("planner-browser@example.invalid")
    page.locator("input[type=password]").fill("synthetic-browser-password")
    page.get_by_role("button",name="Создать аккаунт",exact=True).click()
    expect(page.get_by_role("link",name="Dashboard",exact=True)).to_be_visible()
    token_res=ctx.request.post(origin+"/api/mcp/tokens",data={"label":"synthetic regression"})
    assert token_res.status==201
    token=token_res.json()["token"]["token"]
    def mcp(name,arguments,expect_error=False):
        result=ctx.request.post(origin+"/mcp",headers={"Authorization":"Bearer "+token,"Accept":"application/json, text/event-stream","MCP-Protocol-Version":"2025-11-25"},data={"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":name,"arguments":arguments}})
        assert result.ok, result.status
        body=result.json()["result"]
        if expect_error:
            assert body.get("isError"),body
            return body
        assert not body.get("isError"),body
        return body["structuredContent"]
    created=mcp("create_post",{"topic":"MCP draft","platform":"VK","caption":"Original caption","status":"text-ready","idempotency_key":"browser-test-draft-one"})["post"]
    post_id=created["id"]
    page.goto(origin+"/dashboard")
    card=page.locator(f'[data-post-id="{post_id}"]')
    expect(card).to_be_visible()
    expect(card).to_contain_text("Без даты")
    expect(card).to_contain_text("VK")
    # Actual HTML5 drag-and-drop, not just invoke a status callback.
    card.drag_to(page.locator('[data-status="visual-ready"]'))
    expect(page.locator('[data-status="visual-ready"]').locator(f'[data-post-id="{post_id}"]')).to_be_visible()
    wait_saved(lambda d: next(p for p in d["posts"] if p["id"]==post_id)["status"]=="visual-ready")
    assert mcp("list_posts",{"platform":"VK"})["result"][0]["id"]==post_id
    # Concurrent MCP caption and browser status change: 409 followed by non-destructive rebase.
    mcp("update_post",{"post_id":post_id,"updates":{"caption":"Concurrent caption"}})
    card.locator("select").select_option("idea")
    merged=wait_saved(lambda d: any(p["id"]==post_id and p["status"]=="idea" and p["aiResponse"]=="Concurrent caption" for p in d["posts"]))
    assert len(merged["posts"])==1 and "mcpIdempotency" in merged
    # Same-field conflict is visible and requires explicit selection, never an automatic overwrite.
    mcp("update_post",{"post_id":post_id,"updates":{"status":"prompt-ready"}})
    card.locator("select").select_option("text-ready")
    expect(page.get_by_text("Конфликт синхронизации:",exact=False)).to_be_visible(timeout=10000)
    assert snapshot()["data"]["posts"][0]["status"]=="prompt-ready"
    page.get_by_role("button",name="Сохранить мои значения").click()
    wait_saved(lambda d: d["posts"][0]["status"]=="text-ready")
    # A failed network save must survive reload and retry from the account-scoped queue.
    block_put=lambda route: route.abort() if route.request.method=="PUT" else route.continue_()
    page.route(origin+"/api/sync",block_put)
    card.locator("select").select_option("visual-ready")
    expect(page.get_by_role("button",name="Повторить синхронизацию")).to_be_visible(timeout=10000)
    assert snapshot()["data"]["posts"][0]["status"]=="text-ready"
    page.unroute(origin+"/api/sync",block_put)
    page.reload()
    expect(page.locator('[data-status="visual-ready"]').locator(f'[data-post-id="{post_id}"]')).to_be_visible()
    wait_saved(lambda d: d["posts"][0]["status"]=="visual-ready")
    # Browser quota failure cannot block an online save.
    page.evaluate("""() => { const original=Storage.prototype.setItem; Storage.prototype.setItem=function(key,value){ if(key.startsWith('art-content-planner-pending:')) throw new DOMException('Quota exceeded','QuotaExceededError'); return original.call(this,key,value); }; window.restoreStorage=()=>{Storage.prototype.setItem=original}; }""")
    card.locator("select").select_option("idea")
    wait_saved(lambda d: d["posts"][0]["status"]=="idea")
    page.evaluate("window.restoreStorage()")
    card.locator("select").select_option("visual-ready")
    wait_saved(lambda d: d["posts"][0]["status"]=="visual-ready")
    # Another authenticated browser session observes the same records and a subsequent move.
    second=browser.new_context(viewport={"width":1280,"height":900})
    res=second.request.post(origin+"/api/auth/login",data={"email":"planner-browser@example.invalid","password":"synthetic-browser-password"})
    assert res.ok
    other=second.new_page()
    other.route("**/*",lambda route: route.continue_() if route.request.url.startswith(origin) or route.request.url.startswith("data:") else route.abort())
    other.goto(origin+"/dashboard")
    expect(other.locator('[data-status="visual-ready"]').locator(f'[data-post-id="{post_id}"]')).to_be_visible()
    card.locator("select").select_option("text-ready")
    wait_saved(lambda d: d["posts"][0]["status"]=="text-ready")
    other.evaluate("window.dispatchEvent(new Event('focus'))")
    expect(other.locator('[data-status="text-ready"]').locator(f'[data-post-id="{post_id}"]')).to_be_visible()
    second.close()
    # Keyboard/mobile alternative requires a date for scheduled state.
    card.locator("select").select_option("scheduled")
    expect(page.get_by_role("region",name="Назначение расписания")).to_be_visible()
    panel=page.get_by_role("region",name="Назначение расписания")
    panel.locator("input[type=date]").fill("2027-01-05")
    panel.locator("input[type=time]").fill("18:30")
    panel.get_by_role("button",name="Сохранить",exact=True).click()
    wait_saved(lambda d: d["posts"][0]["date"]=="2027-01-05" and d["posts"][0]["status"]=="scheduled")
    # MCP upload -> decoded editor preview -> separate authenticated browser -> MCP read.
    upload={"target_type":"post","target_id":post_id,"mime_type":"image/png","image_base64":base64.b64encode(PNG).decode(),"idempotency_key":"browser-upload-stage-34"}
    upload_result=mcp("upload_image",upload)
    retry=mcp("upload_image",upload)
    assert retry["duplicate"] and retry["revision"]==upload_result["revision"]
    page.goto(origin+"/posts/"+post_id)
    expect(page.locator("#ai-response")).to_have_value("Concurrent caption")
    preview=page.get_by_alt_text("Визуал 1",exact=True)
    expect(preview).to_be_visible()
    expect(preview).to_have_js_property("naturalWidth",2)
    separate=browser.new_context(viewport={"width":1280,"height":900})
    assert separate.request.post(origin+"/api/auth/login",data={"email":"planner-browser@example.invalid","password":"synthetic-browser-password"}).ok
    fresh=separate.new_page()
    fresh.route("**/*",lambda route: route.continue_() if route.request.url.startswith(origin) or route.request.url.startswith("data:") else route.abort())
    fresh.goto(origin+"/posts/"+post_id)
    expect(fresh.get_by_alt_text("Визуал 1",exact=True)).to_have_js_property("naturalWidth",2)
    separate.close()
    assert mcp("get_post",{"post_id":post_id})["post"]["mediaUrls"]==["data:image/png;base64,"+upload["image_base64"]]
    # Browser file input follows the same policy and attaches to the same Post ID.
    page.locator("#post-media-file").set_input_files({"name":"sample.png","mimeType":"image/png","buffer":WEB_PNG})
    expect(page.get_by_role("button",name="Удалить изображение 2")).to_be_visible()
    page.get_by_role("button",name="Сохранить",exact=True).click()
    wait_saved(lambda d: len(d["posts"][0].get("mediaUrls",[]))==2)
    assert len(mcp("get_post",{"post_id":post_id})["post"]["mediaUrls"])==2
    # Month view, week navigation, transfer to a different day without duplication.
    page.goto(origin+"/calendar?date=2027-01-05")
    expect(page.locator('[data-date="2027-01-05"]').locator(f'[data-post-id="{post_id}"]')).to_be_visible()
    expect(page.locator(f'[data-post-id="{post_id}"] img')).to_be_visible()
    page.get_by_role("button",name="Неделя",exact=True).click()
    expect(page.locator('[data-date="2027-01-05"]')).to_be_visible()
    page.get_by_role("button",name="Следующий период").click()
    expect(page.locator('[data-date="2027-01-12"]')).to_be_visible()
    page.get_by_role("button",name="Предыдущий период").click()
    page.locator(f'[data-post-id="{post_id}"]').drag_to(page.locator('[data-date="2027-01-06"]'))
    wait_saved(lambda d: d["posts"][0]["date"]=="2027-01-06")
    assert len(snapshot()["data"]["posts"])==1
    # Abort a preview with an existing post. No deletion or publication before approval.
    page.goto(origin+"/generate")
    page.locator('input[type=month]').fill("2027-01")
    page.get_by_role("button",name="Сгенерировать контент-план").click()
    expect(page.get_by_role("heading",name="Просмотр контент-плана")).to_be_visible()
    page.get_by_role("button",name="Отклонить").click()
    expect(page.get_by_role("heading",name="Генерация контент-плана на месяц")).to_be_visible()
    assert len(snapshot()["data"]["posts"])==1
    # Approve January plan, all IDs refer to canonical posts, no occupied-slot overwrite.
    page.locator('input[type=month]').fill("2027-01")
    page.get_by_role("button",name="Сгенерировать контент-план").click()
    expect(page.get_by_role("heading",name="Просмотр контент-плана")).to_be_visible()
    page.get_by_role("button",name="Одобрить и добавить в календарь").click()
    expect(page.get_by_role("heading",name="Календарь публикаций")).to_be_visible()
    saved=wait_saved(lambda d: len(d["monthlyPlans"])==1)
    assert len(saved["posts"])>1
    ids=[p["id"] for p in saved["posts"]]
    assert len(ids)==len(set(ids))
    assert set(saved["monthlyPlans"][0]["postIds"]).issubset(ids)
    assert next(p for p in saved["posts"] if p["id"]==post_id)["aiResponse"]=="Concurrent caption"
    # Revisit the generator with identical occupied slots; approval must be disabled.
    page.goto(origin+"/generate")
    page.locator('input[type=month]').fill("2027-01")
    page.get_by_role("button",name="Сгенерировать контент-план").click()
    expect(page.get_by_role("heading",name="Просмотр контент-плана")).to_be_visible()
    expect(page.get_by_role("button",name="Одобрить и добавить в календарь")).to_be_disabled()
    assert len(snapshot()["data"]["posts"])==len(ids)
    # Batch MCP plan shares the same month approval policy and persists atomically.
    existing = mcp("create_post",{"topic":"Reserved slot","date":"2027-02-05","time":"10:00"})["post"]
    batch={"month":"2027-02","idempotency_key":"browser-month-batch","posts":[
        {"topic":"First batch post","date":"2027-02-04","time":"10:00","platform":"LinkedIn","caption":"Batch caption"},
        {"topic":"Do not overwrite","date":"2027-02-05","time":"10:00"},
        {"topic":"Second batch post","date":"2027-02-06","time":"10:00","platform":"TikTok"}]}
    before=snapshot()["data"]
    mcp("create_monthly_plan",{**batch,"idempotency_key":"invalid-month-batch","posts":[*batch["posts"],{"topic":"Invalid","date":"2027-02-30","time":"10:00"}]},True)
    assert snapshot()["data"]==before
    result=mcp("create_monthly_plan",batch)
    assert result["created"]==2 and result["skipped"]==1
    assert mcp("create_monthly_plan",batch)["post_ids"]==result["post_ids"]
    mcp("create_monthly_plan",{**batch,"posts":batch["posts"][:1]},True)
    after=snapshot()["data"]
    assert len(after["posts"])==len(before["posts"])+2
    assert next(p for p in after["monthlyPlans"] if p["id"]==result["plan_id"])["postIds"]==result["post_ids"]
    assert next(p for p in after["posts"] if p["id"]==existing["id"])==existing
    page.goto(origin+"/calendar?date=2027-02-04")
    for batch_id in result["post_ids"]:
        expect(page.locator(f'[data-post-id="{batch_id}"]')).to_be_visible()
    if os.environ.get("ACP_TEST_SCREENSHOTS_DIR"):
        screenshots=Path(os.environ["ACP_TEST_SCREENSHOTS_DIR"])
        screenshots.mkdir(parents=True,exist_ok=True)
        page.goto(origin+"/dashboard")
        expect(page.locator(f'[data-post-id="{post_id}"]')).to_be_attached()
        page.screenshot(path=str(screenshots/"board-desktop.png"),full_page=True)
        page.goto(origin+"/calendar?date=2027-01-06")
        expect(page.locator(f'[data-post-id="{post_id}"]')).to_be_attached()
        page.screenshot(path=str(screenshots/"calendar-desktop.png"),full_page=True)
    # Responsive: no viewport overflow; card status menu remains available.
    page.set_viewport_size({"width":375,"height":812})
    page.goto(origin+"/dashboard")
    expect(page.locator(f'[data-post-id="{post_id}"]')).to_be_attached()
    assert page.evaluate("document.documentElement.scrollWidth <= window.innerWidth+1")
    mobile_card=page.locator(f'[data-post-id="{post_id}"]')
    mobile_card.locator('select').select_option('visual-ready')
    wait_saved(lambda d: next(p for p in d['posts'] if p['id']==post_id)['status']=='visual-ready')
    if os.environ.get("ACP_TEST_SCREENSHOTS_DIR"): page.screenshot(path=str(Path(os.environ["ACP_TEST_SCREENSHOTS_DIR"])/"board-mobile.png"),full_page=True)
    assert not errors, errors
    print("Planner browser PASS: MCP→board, drag/drop, conflict merge and choice, pending reload, second browser, image, schedule, week/month, cancel/approve and retry, atomic MCP month batch, mobile")
    ctx.close()

def main():
    server=subprocess.Popen(["node","scripts/planner-browser-fixture.mjs"],stdout=subprocess.PIPE,text=True)
    try:
        config=json.loads(server.stdout.readline())
        with sync_playwright() as playwright:
            options={"headless":True}
            if os.environ.get("ACP_TEST_CHROMIUM_PATH"):
                options.update(executable_path=os.environ["ACP_TEST_CHROMIUM_PATH"],args=["--no-sandbox"])
            browser=playwright.chromium.launch(**options)
            try:
                run(browser,config["origin"])
            finally:
                browser.close()
    finally:
        server.terminate();server.wait(timeout=10)
if __name__=="__main__":
    main()
