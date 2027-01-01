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
    await bot.sendMessage(roomId, "A reply", id);
    for (const selector of [".mx_RoomView_body", ".mx_ThreadView"]) {
        const panel = page.locator(selector);
        if (selector === ".mx_ThreadView") await page.getByTestId("thread-summary").first().click();
        const marker = panel.locator("[data-textual-body-edited-marker]").first();
        await expect(marker).toBeVisible();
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
