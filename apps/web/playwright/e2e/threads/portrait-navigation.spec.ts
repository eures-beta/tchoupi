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
