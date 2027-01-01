/*
 * SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only OR LicenseRef-Element-Commercial
 * Please see LICENSE files in the repository root for full details.
 */

import { test, expect } from "../../element-web-test";
import { createBot } from "../crypto/utils";

test.use({
    config: async ({ homeserver }, use) => {
        await use({
            tchap_standalone: true,
            default_server_config: { "m.homeserver": { base_url: homeserver.baseUrl, server_name: "localhost" } },
            disable_login_language_selector: false,
            homeserver_list: [{ base_url: homeserver.baseUrl, server_name: "Test" }],
        });
    },
});

for (const width of [360, 568, 900]) {
    test(`login fields and language fit at ${width}px`, async ({ page }) => {
        await page.setViewportSize({ width, height: 850 });
        await page.goto("/#/login");
        const form = page.locator(".mx_AuthPage");
        await expect(form.locator(".mx_AuthBody_language")).toBeVisible();
        const password = form.locator('input[type="password"]').first();
        await expect(password).toBeVisible();
        await password.scrollIntoViewIfNeeded();
        await expect(password).toBeInViewport({ ratio: 1 });
        expect(await form.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
    });
}

test("identity verification fits the same narrow viewport as login", async ({ page, homeserver, credentials }) => {
    await page.setViewportSize({ width: 568, height: 640 });
    await createBot(page, homeserver, credentials, true);
    // The test homeserver account has a Matrix ID but no linked email address.
    await page.route(homeserver.baseUrl + "/_matrix/client/*/login", async (route) => {
        if (route.request().method() !== "POST") return route.continue();
        const postData = {
            ...route.request().postDataJSON(),
            identifier: { type: "m.id.user", user: credentials.userId },
        };
        return route.continue({ postData: JSON.stringify(postData) });
    });
    await page.getByRole("textbox", { name: "Email" }).fill("portrait@example.org");
    await page.locator('input[name="password"]').fill(credentials.password!);
    await page.locator(".mx_Login_submit").click();
    const card = page.locator(".mx_CompleteSecurityBody");
    await expect(card).toBeVisible({ timeout: 15000 });
    for (const width of [568, 360, 900]) {
        await page.setViewportSize({ width, height: 640 });
        await expect(card.locator(".mx_SetupEncryptionBody")).toBeVisible();
        const pageWidth = await page.locator(".mx_AuthPage").evaluate((node) => node.scrollWidth);
        expect(pageWidth).toBeLessThanOrEqual(width + 1);
        for (const button of await card.getByRole("button").all()) {
            await button.scrollIntoViewIfNeeded();
            // Subpixel scroll rounding may leave a fraction of a pixel outside the viewport.
            await expect(button).toBeInViewport({ ratio: 0.99 });
            const rect = await button.boundingBox();
            expect(rect!.x).toBeGreaterThanOrEqual(0);
            expect(rect!.x + rect!.width).toBeLessThanOrEqual(width);
        }
    }
});

for (const screen of ["forgot_password", "register"]) {
    test(`${screen} fits a narrow screen`, async ({ page }) => {
        await page.setViewportSize({ width: 360, height: 560 });
        await page.goto("/#/" + screen);
        const form = page.locator(".mx_AuthPage");
        await expect(form.locator("main")).toBeVisible();
        await expect(form.getByRole("button").last()).toBeVisible();
        expect(await form.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
    });
}
