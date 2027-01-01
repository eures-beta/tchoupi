/*
 * SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only OR LicenseRef-Element-Commercial
 * Please see LICENSE files in the repository root for full details.
 */

import { test, expect } from "../../element-web-test";

test.use({
    config: async ({ homeserver }, use) => {
        await use({
            tchap_standalone: true,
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
