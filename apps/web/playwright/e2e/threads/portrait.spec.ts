/*
 * SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only OR LicenseRef-Element-Commercial
 * Please see LICENSE files in the repository root for full details.
 */

import { SettingLevel } from "../../../src/settings/SettingLevel";
import { Layout } from "../../../src/settings/enums/Layout";
import { test, expect } from "../../element-web-test";

test.use({ displayName: "Ada", botCreateOpts: { displayName: "Sam", autoAcceptInvites: true } });

test("edited bubbles devote a full row to text in rooms and threads", async ({ app, page, bot }) => {
    await page.setViewportSize({ width: 900, height: 1400 });
    await app.settings.setValue("layout", null, SettingLevel.DEVICE, Layout.Bubble);
    const roomId = await app.client.createRoom({});
    await app.client.inviteUser(roomId, bot.credentials!.userId);
    await bot.joinRoom(roomId);
    await page.goto("/#/room/" + roomId);
    const { event_id: id } = await bot.sendMessage(roomId, "Draft");
    const body = "A readable paragraph with several words. ".repeat(5);
    await bot.sendMessage(roomId, {
        "msgtype": "m.text",
        "body": "* " + body,
        "m.new_content": { msgtype: "m.text", body },
        "m.relates_to": { rel_type: "m.replace", event_id: id },
    });
    await expect(page.locator(".mx_RoomView_body [data-textual-body-edited-marker]").first()).toBeVisible();
    await bot.sendMessage(roomId, "A reply", id);
    for (const selector of [".mx_RoomView_body", ".mx_ThreadView"]) {
        const panel = page.locator(selector);
        if (selector === ".mx_ThreadView") await page.getByTestId("thread-summary").first().click();
        const marker = panel.locator("[data-textual-body-edited-marker]").first();
        await expect(marker).toBeVisible({ timeout: 15000 });
        const geometry = await marker.evaluate((button) => {
            const wrapper = button.closest("[data-textual-body-annotation-wrapper]")!;
            const text = wrapper.firstElementChild!.getBoundingClientRect();
            const tile = button.closest(".mx_EventTile_line")!.getBoundingClientRect();
            return { below: button.getBoundingClientRect().top >= text.bottom - 1, ratio: text.width / tile.width };
        });
        expect(geometry.below).toBe(true);
        expect(geometry.ratio).toBeGreaterThan(0.75);
    }
});

test("a compact thread preserves the draft and leaves the room alongside on wide screens", async ({
    app,
    page,
    bot,
}) => {
    await page.setViewportSize({ width: 900, height: 1400 });
    const roomId = await app.client.createRoom({ name: "Watercooler" });
    await app.client.inviteUser(roomId, bot.credentials!.userId);
    await bot.joinRoom(roomId);
    await page.goto("/#/room/" + roomId);
    const { event_id: id } = await bot.sendMessage(roomId, "A question");
    await bot.sendMessage(roomId, "An answer", id);
    const room = page.locator(".mx_RoomView_body");
    const composer = room.getByTestId("basicmessagecomposer");
    await composer.fill("Unsent draft");
    const summary = room.getByTestId("thread-summary");
    await summary.click();
    const back = page.locator(".mx_ThreadView_roomBack");
    await expect(back).toContainText("Watercooler");
    await expect(room).toBeHidden();
    await expect(page.getByTestId("basicmessagecomposer").filter({ visible: true })).toHaveCount(1);
    await page.setViewportSize({ width: 568, height: 758 });
    await expect(back).toBeVisible();
    await back.click();
    await expect(composer).toHaveText("Unsent draft");
    await summary.click();
    await page.setViewportSize({ width: 1600, height: 900 });
    await expect(room).toBeVisible();
    await expect(page.locator(".mx_ThreadView")).toBeVisible();
    await expect(back).toBeHidden();
});

test("tablet navigation shows one view at a time and returns to a draft", async ({ app, page, user: _user }) => {
    await page.setViewportSize({ width: 568, height: 758 });
    const roomId = await app.client.createRoom({ name: "Kitchen" });
    await page.goto("/#/room/" + roomId);
    const toggle = page.locator(".mx_MatrixChat_roomsToggle");
    const composer = page.locator(".mx_RoomView_body").getByTestId("basicmessagecomposer");
    await composer.fill("Keep me");
    await expect(page.locator("#left-panel")).toBeHidden();
    await toggle.click();
    await expect(page.locator("#left-panel")).toBeVisible();
    await expect(page.locator("#left-panel")).not.toHaveAttribute("inert", "");
    await expect(composer).toBeHidden();
    await toggle.click();
    await expect(composer).toHaveText("Keep me");
    await page.setViewportSize({ width: 1440, height: 900 });
    await expect(toggle).toBeHidden();
    await expect(page.locator(".mx_MatrixChat_refresh")).toBeHidden();
    await expect(page.locator("html")).toHaveCSS("overscroll-behavior-y", "none");
});

test("room controls and a long draft stay within the tablet", async ({ app, page, user: _user }) => {
    await page.setViewportSize({ width: 420, height: 900 });
    const roomId = await app.client.createRoom({ name: "Watercooler" });
    await page.goto("/#/room/" + roomId);
    const header = page.locator(".mx_RoomHeader");
    await expect(header.getByText("Watercooler", { exact: true }).first()).toBeVisible();
    const composer = page.locator(".mx_RoomView_body").getByTestId("basicmessagecomposer");
    const lock = page.locator(".mx_MessageComposer_e2eIconWrapper");
    await expect(lock).toBeVisible();
    const lockBox = (await lock.boundingBox())!;
    expect((await composer.boundingBox())!.x).toBeGreaterThan(lockBox.x + lockBox.width);
    await composer.fill("A".repeat(150));
    for (const selector of [".mx_RoomHeader", ".mx_MessageComposer_row", ".mx_MessageComposer_actions"]) {
        const element = page.locator(selector).first();
        await expect(element).toBeInViewport({ ratio: 1 });
        expect(await element.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
    }
});

test("welcome text and space search fit in a narrow pane", async ({ app, page, user: _user }) => {
    await page.setViewportSize({ width: 568, height: 758 });
    const room = await app.client.createRoom({ name: "Kitchen" });
    await page.goto("/#/room/" + room);
    const intro = page.locator(".mx_NewRoomIntro");
    await expect(intro).toBeVisible();
    expect(await intro.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
    const space = await app.client.createSpace({ name: "Research".repeat(12) });
    await page.goto("/#/room/" + space);
    const landing = page.locator(".mx_SpaceRoomView_landing");
    await expect(landing.locator(".mx_SearchBox")).toBeVisible();
    expect(await landing.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
});

test("selecting a room never strands the user in its compact thread", async ({ app, page, bot }) => {
    await page.setViewportSize({ width: 900, height: 1400 });
    const roomId = await app.client.createRoom({ name: "Watercooler" });
    await app.client.inviteUser(roomId, bot.credentials!.userId);
    await bot.joinRoom(roomId);
    await page.goto("/#/room/" + roomId);
    const { event_id: id } = await bot.sendMessage(roomId, "A question");
    await bot.sendMessage(roomId, "An answer", id);
    const room = page.locator(".mx_RoomView_body");
    const composer = room.getByTestId("basicmessagecomposer");
    const thread = page.locator(".mx_ThreadView");
    const tile = page.locator("#left-panel").getByText("Watercooler", { exact: true }).first();
    const summary = room.getByTestId("thread-summary");
    await composer.fill("Draft in the room");
    await summary.click();
    await expect(room).toBeHidden();
    // Dispatch to the actual room tile even when device verification covers the list.
    await tile.dispatchEvent("click");
    await expect(room).toBeVisible();
    await expect(thread).toBeHidden();
    await expect(composer).toHaveText("Draft in the room");

    await page.setViewportSize({ width: 568, height: 758 });
    await summary.click();
    await expect(thread).toBeVisible();
    await page.locator(".mx_MatrixChat_roomsToggle").click();
    await tile.dispatchEvent("click");
    await expect(page.locator("#left-panel")).toBeHidden();
    await expect(room).toBeVisible();
    await expect(thread).toBeHidden();

    await page.setViewportSize({ width: 1600, height: 900 });
    await summary.click();
    await expect(thread).toBeVisible();
    await tile.dispatchEvent("click");
    await expect(room).toBeVisible();
    await expect(thread).toBeVisible();
});

test("Escape returns from the compact thread and respects the room list and wide layout", async ({
    app,
    page,
    bot,
}) => {
    await page.setViewportSize({ width: 900, height: 1400 });
    const roomId = await app.client.createRoom({ name: "Watercooler" });
    await app.client.inviteUser(roomId, bot.credentials!.userId);
    await bot.joinRoom(roomId);
    await page.goto("/#/room/" + roomId);
    const { event_id: id } = await bot.sendMessage(roomId, "A question");
    await bot.sendMessage(roomId, "An answer", id);
    const room = page.locator(".mx_RoomView_body");
    const composer = room.getByTestId("basicmessagecomposer");
    const thread = page.locator(".mx_ThreadView");
    const summary = room.getByTestId("thread-summary");
    await composer.fill("Preserved room draft");
    await summary.click();
    await expect(room).toBeHidden();
    await thread.getByTestId("basicmessagecomposer").fill("Thread draft");
    await page.keyboard.press("Escape");
    await expect(thread).toBeHidden();
    await expect(composer).toHaveText("Preserved room draft");
    await summary.click();
    await expect(thread.getByTestId("basicmessagecomposer")).toHaveText("Thread draft");

    await page.setViewportSize({ width: 568, height: 758 });
    await page.locator(".mx_MatrixChat_roomsToggle").click();
    await expect(page.locator("#left-panel")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator("#left-panel")).toBeHidden();
    await expect(thread).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(room).toBeVisible();
    await expect(thread).toBeHidden();

    await page.setViewportSize({ width: 1600, height: 900 });
    await summary.click();
    await expect(thread).toBeVisible();
    await thread.getByTestId("basicmessagecomposer").press("Escape");
    await expect(room).toBeVisible();
    await expect(thread).toBeVisible();
});

test.describe("touch scrolling", () => {
    test.use({ hasTouch: true });

    test("only vertical overscroll reaches the browser on a tablet", async ({ app, page, user: _user }) => {
        await page.setViewportSize({ width: 568, height: 640 });
        const roomId = await app.client.createRoom({ name: "Watercooler" });
        await page.goto("/#/room/" + roomId);
        await expect(page.locator(".mx_MatrixChat_roomsToggle")).toBeVisible();
        const root = page.locator("html");
        await expect(root).toHaveCSS("overscroll-behavior-y", "auto");
        await expect(root).toHaveCSS("overscroll-behavior-x", "none");

        const refresh = page.locator(".mx_MatrixChat_refresh");
        await expect(refresh).toBeInViewport({ ratio: 1 });
        const reloaded = page.waitForEvent("load");
        await refresh.click();
        await reloaded;
        await expect(page.locator(".mx_RoomHeader")).toContainText("Watercooler");
    });
});
