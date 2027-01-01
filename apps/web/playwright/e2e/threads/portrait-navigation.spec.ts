/*
 * SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only OR LicenseRef-Element-Commercial
 * Please see LICENSE files in the repository root for full details.
 */

import { test, expect } from "../../element-web-test";

test.use({ hasTouch: true, displayName: "Ada", botCreateOpts: { displayName: "Sam", autoAcceptInvites: true } });

test("reading a room or thread on touch leaves the keyboard closed until a tap", async ({ app, page, bot }) => {
    await page.setViewportSize({ width: 568, height: 758 });
    const roomId = await app.client.createRoom({ name: "Watercooler" });
    await app.client.inviteUser(roomId, bot.credentials!.userId);
    await bot.joinRoom(roomId);
    await page.goto("/#/room/" + roomId);
    const { event_id: id } = await bot.sendMessage(roomId, "A question");
    await bot.sendMessage(roomId, "An answer", id);
    const room = page.locator(".mx_RoomView_body");
    const composer = room.getByTestId("basicmessagecomposer");
    await expect(room.getByTestId("thread-summary")).toBeVisible();
    await expect(composer).not.toBeFocused();
    await composer.tap();
    await expect(composer).toBeFocused();
    await room.getByTestId("thread-summary").tap();
    const reply = page.locator(".mx_ThreadView").getByTestId("basicmessagecomposer");
    await expect(reply).toBeVisible();
    await expect(reply).not.toBeFocused();
    await reply.tap();
    await expect(reply).toBeFocused();
});

test("opening and refreshing a space on touch leaves its search field unfocused", async ({
    app,
    page,
    user: _user,
}) => {
    await page.setViewportSize({ width: 568, height: 758 });
    const space = await app.client.createSpace({ name: "Research" });
    await page.goto("/#/room/" + space);
    const search = page.locator(".mx_SpaceRoomView_landing .mx_SpaceHierarchy_search");
    await expect(search).toBeVisible();
    await expect(search).not.toBeFocused();
    const loaded = page.waitForEvent("load");
    await page.locator(".mx_MatrixChat_refresh").tap();
    await loaded;
    await expect(search).toBeVisible();
    await expect(search).not.toBeFocused();
    await search.tap();
    await expect(search).toBeFocused();
});

test("Back from a thread returns to its parent, then to rooms, even after switching rooms", async ({
    app,
    page,
    bot,
}) => {
    await page.setViewportSize({ width: 568, height: 758 });
    const first = await app.client.createRoom({ name: "General" });
    const roomId = await app.client.createRoom({ name: "Watercooler" });
    await app.client.inviteUser(roomId, bot.credentials!.userId);
    await bot.joinRoom(roomId);
    await page.goto("/#/room/" + first);
    await expect(page.locator(".mx_RoomHeader")).toContainText("General");
    await page.locator(".mx_MatrixChat_roomsToggle").tap();
    const list = page.locator("#left-panel");
    const tile = list.getByText("Watercooler", { exact: true }).first();
    await tile.dispatchEvent("click");
    await expect(page.locator(".mx_RoomHeader")).toContainText("Watercooler");
    const { event_id: id } = await bot.sendMessage(roomId, "A question");
    await bot.sendMessage(roomId, "An answer", id);
    const room = page.locator(".mx_RoomView_body");
    const initialUrl = page.url();
    await room.getByTestId("thread-summary").tap();
    await expect(page.locator(".mx_ThreadView")).toBeVisible();
    await page.goBack();
    await expect(page.locator(".mx_ThreadView")).toBeHidden();
    await expect(room).toBeVisible();
    await expect(page).toHaveURL(initialUrl);
    await page.goBack();
    await expect(tile).toBeVisible();
    await expect(room).toBeHidden();
    await tile.dispatchEvent("click");
    await expect(room).toBeVisible();
    await page.goBack();
    await expect(tile).toBeVisible();
    await expect(page).toHaveURL(initialUrl);
});

test("refresh preserves separate drafts, thread, parent and room list", async ({ app, page, bot }) => {
    await page.setViewportSize({ width: 568, height: 758 });
    const roomId = await app.client.createRoom({ name: "Watercooler" });
    await app.client.inviteUser(roomId, bot.credentials!.userId);
    await bot.joinRoom(roomId);
    await page.goto("/#/room/" + roomId);
    const { event_id: id } = await bot.sendMessage(roomId, "A question");
    await bot.sendMessage(roomId, "An answer", id);
    const room = page.locator(".mx_RoomView_body");
    const composer = room.getByTestId("basicmessagecomposer");
    const thread = page.locator(".mx_ThreadView");
    const reply = thread.getByTestId("basicmessagecomposer");
    const refresh = async (): Promise<void> => {
        const loaded = page.waitForEvent("load");
        await page.locator(".mx_MatrixChat_refresh").tap();
        await loaded;
    };
    await composer.fill("Draft for Watercooler");
    await room.getByTestId("thread-summary").tap();
    await reply.fill("Draft for thread");
    await refresh();
    await expect(thread).toContainText("An answer", { timeout: 15000 });
    await expect(reply).toHaveText("Draft for thread");
    await expect(reply).not.toBeFocused();
    await page.goBack();
    await expect(composer).toHaveText("Draft for Watercooler");
    await expect(composer).toBeVisible();
    await refresh();
    await expect(composer).toHaveText("Draft for Watercooler");
    await expect(thread).toBeHidden();
    await page.locator(".mx_MatrixChat_roomsToggle").tap();
    await refresh();
    await expect(page.locator("#left-panel").getByText("Watercooler", { exact: true }).first()).toBeVisible();
    await expect(room).toBeHidden();
    await page.locator(".mx_MatrixChat_roomsToggle").tap();
    await expect(composer).toHaveText("Draft for Watercooler");
});

test("refresh keeps the visible paragraph in a scrolled room", async ({ app, page, bot }) => {
    await page.setViewportSize({ width: 568, height: 640 });
    const roomId = await app.client.createRoom({ name: "Long room" });
    await app.client.inviteUser(roomId, bot.credentials!.userId);
    await bot.joinRoom(roomId);
    await page.goto("/#/room/" + roomId);
    const panel = page.locator(".mx_RoomView_body .mx_ScrollPanel").first();
    for (let i = 1; i <= 8; ++i) await bot.sendMessage(roomId, "Message " + i + " " + "A long paragraph. ".repeat(20));
    const marker = panel.getByText(/^Message 5 /).first();
    await expect(panel.getByText(/^Message 8 /).first()).toBeVisible();
    await marker.evaluate((node) => node.scrollIntoView({ block: "center" }));
    await expect(marker).toBeInViewport();
    const before = (await marker.boundingBox())!.y;
    const loaded = page.waitForEvent("load");
    await page.locator(".mx_MatrixChat_refresh").tap();
    await loaded;
    await expect(marker).toBeInViewport();
    await expect.poll(async () => Math.abs((await marker.boundingBox())!.y - before)).toBeLessThan(3);
});

test("a pull at the first event does not have to scroll through a blank page", async ({
    app,
    page,
    bot,
    browserName,
}) => {
    test.skip(browserName !== "chromium", "Touch input uses Chromium CDP");
    await page.setViewportSize({ width: 568, height: 758 });
    const roomId = await app.client.createRoom({ name: "General" });
    await app.client.inviteUser(roomId, bot.credentials!.userId);
    await bot.joinRoom(roomId);
    await page.goto("/#/room/" + roomId);
    await bot.sendMessage(roomId, "First page " + "A paragraph. ".repeat(48));
    const panel = page.locator(".mx_RoomView_body .mx_ScrollPanel").first();
    await expect(panel.getByText(/^First page /)).toBeVisible();
    await expect.poll(() => panel.evaluate((node) => node.scrollHeight - node.clientHeight)).toBeGreaterThan(0);
    // Bring the first item into view, as a reader would, without scrolling beyond it.
    const first = panel.locator(".mx_RoomView_MessageList > :first-child");
    await panel.evaluate((node) => {
        const firstItem = node.querySelector(".mx_RoomView_MessageList > :first-child")!;
        node.scrollTop += firstItem.getBoundingClientRect().top - node.getBoundingClientRect().top - 20;
    });
    await expect(first).toBeInViewport();
    await expect.poll(() => panel.evaluate((node) => node.scrollTop)).toBeLessThan(2);
    const session = await page.context().newCDPSession(page);
    await expect.poll(() => panel.evaluate((node) => node.contains(document.elementFromPoint(485, 380)))).toBe(true);
    await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: 485, y: 380 }] });
    await session.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: 485, y: 560 }] });
    await expect(page.locator(".mx_MatrixChat_refresh")).toHaveAttribute("data-ready", "true");
    const loaded = page.waitForEvent("load");
    await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await loaded;
    await expect(first).toBeInViewport();
    await session.detach();
});

test("pull to refresh in rooms, a room and its thread uses the same restoration", async ({
    app,
    page,
    bot,
    browserName,
}) => {
    test.skip(browserName !== "chromium", "Touch input uses Chromium CDP");
    await page.setViewportSize({ width: 568, height: 1100 });
    const roomId = await app.client.createRoom({ name: "Watercooler" });
    await app.client.inviteUser(roomId, bot.credentials!.userId);
    await bot.joinRoom(roomId);
    await page.goto("/#/room/" + roomId);
    const { event_id: id } = await bot.sendMessage(roomId, "A question");
    await bot.sendMessage(roomId, "An answer", id);
    const session = await page.context().newCDPSession(page);
    const pull = async (container: string): Promise<void> => {
        await expect
            .poll(() =>
                page.evaluate((selector) => Boolean(document.elementFromPoint(485, 380)?.closest(selector)), container),
            )
            .toBe(true);
        await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: 485, y: 380 }] });
        await session.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: 485, y: 560 }] });
        await expect(page.locator(".mx_MatrixChat_refresh")).toHaveAttribute("data-ready", "true");
        const loaded = page.waitForEvent("load");
        await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
        await loaded;
    };
    const room = page.locator(".mx_RoomView_body");
    const toggle = page.locator(".mx_MatrixChat_roomsToggle");
    await expect(room.getByTestId("thread-summary")).toBeVisible();
    await toggle.tap();
    await pull("#left-panel");
    await expect(page.locator("#left-panel")).toBeVisible();
    await toggle.tap();
    await expect(room.getByTestId("thread-summary")).toBeVisible();
    await pull(".mx_RoomView_body");
    await expect(page.locator(".mx_RoomHeader")).toContainText("Watercooler");
    await room.getByTestId("thread-summary").tap();
    const thread = page.locator(".mx_ThreadView");
    await expect(thread).toContainText("An answer");
    await pull(".mx_ThreadView");
    await expect(page.locator(".mx_MatrixChat_refresh")).toBeVisible({ timeout: 15000 });
    await expect(thread).toContainText("An answer");
    await session.detach();
});

test("selecting a room after reload ignores a cached thread in that room", async ({ app, page, bot }) => {
    await page.setViewportSize({ width: 568, height: 758 });
    const first = await app.client.createRoom({ name: "General" });
    const roomId = await app.client.createRoom({ name: "Watercooler" });
    await app.client.inviteUser(roomId, bot.credentials!.userId);
    await bot.joinRoom(roomId);
    await page.goto("/#/room/" + roomId);
    const { event_id: id } = await bot.sendMessage(roomId, "A question");
    await bot.sendMessage(roomId, "An answer", id);
    const toggle = page.locator(".mx_MatrixChat_roomsToggle");
    const list = page.locator("#left-panel");
    const thread = page.locator(".mx_ThreadView");
    await page.getByTestId("thread-summary").first().tap();
    await expect(thread).toBeVisible();
    await toggle.tap();
    await list.getByText("General", { exact: true }).first().dispatchEvent("click");
    await expect(page.locator(".mx_RoomHeader")).toContainText("General");
    await expect(page).toHaveURL("/#/room/" + first);
    await page.reload();
    await expect(page.locator(".mx_RoomHeader")).toContainText("General");
    await toggle.tap();
    await list.getByText("Watercooler", { exact: true }).first().dispatchEvent("click");
    await expect(page.locator(".mx_RoomHeader")).toContainText("Watercooler");
    await expect(page.locator(".mx_RoomView_body")).toBeVisible();
    await expect(thread).toBeHidden();
});

test("two consecutive native close requests leave the thread then the room", async ({ app, page, bot }) => {
    await page.setViewportSize({ width: 568, height: 758 });
    test.skip(!(await page.evaluate(() => "CloseWatcher" in window)), "Native close requests require CloseWatcher");
    // Android sends the close request directly. Keyboard Escape is already
    // consumed by the application before Chromium can generate one.
    await page.addInitScript(() => {
        const api = window as Window & { CloseWatcher: new () => { requestClose(): void } };
        api.CloseWatcher = new Proxy(api.CloseWatcher, {
            construct(Target, args) {
                const watcher = Reflect.construct(Target, args);
                window.addEventListener("test-system-back", () => watcher.requestClose(), { once: true });
                return watcher;
            },
        });
    });
    const systemBack = (): Promise<boolean> => page.evaluate(() => window.dispatchEvent(new Event("test-system-back")));
    const roomId = await app.client.createRoom({ name: "Watercooler" });
    await app.client.inviteUser(roomId, bot.credentials!.userId);
    await bot.joinRoom(roomId);
    await page.goto("/#/room/" + roomId);
    const { event_id: id } = await bot.sendMessage(roomId, "A question");
    await bot.sendMessage(roomId, "An answer", id);
    await page.reload();
    const room = page.locator(".mx_RoomView_body");
    await room.getByTestId("thread-summary").tap();
    await expect(page.locator(".mx_ThreadView")).toBeVisible();
    await systemBack();
    await expect(room).toBeVisible();
    await expect(page.locator("#left-panel")).toBeHidden();
    await systemBack();
    await expect(page.locator("#left-panel")).toBeVisible();
    await expect(room).toBeHidden();
});

test("a cold encrypted thread shows its messages after delayed pagination", async ({ app, page, user: _user }) => {
    await page.setViewportSize({ width: 568, height: 640 });
    const roomId = await app.client.createRoom({
        name: "Encrypted",
        initial_state: [{ type: "m.room.encryption", state_key: "", content: { algorithm: "m.megolm.v1.aes-sha2" } }],
    });
    await page.goto("/#/room/" + roomId);
    await expect(page.locator(".mx_RoomHeader")).toContainText("Encrypted");
    const { event_id: id } = await app.client.sendMessage(roomId, "Original question");
    await expect(page.getByText("Original question", { exact: true })).toBeVisible();
    await app.client.sendMessage(roomId, "Private answer", id);
    await page.reload();
    const thread = page.locator(".mx_ThreadView");
    await page.getByTestId("thread-summary").first().tap();
    await expect(thread).toContainText("Private answer");
    let resume!: () => void;
    const ready = new Promise<void>((resolve) => {
        resume = resolve;
    });
    await page.route("**/_matrix/client/**/relations/**", async (route) => {
        await ready;
        await route.continue();
    });
    const loaded = page.waitForEvent("load");
    await page.locator(".mx_MatrixChat_refresh").tap();
    await loaded;
    try {
        await expect(thread).toBeVisible({ timeout: 15000 });
    } finally {
        resume();
    }
    await expect(thread).toContainText("Original question", { timeout: 15000 });
    await expect(thread).toContainText("Private answer");
});
