/*
 * SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only OR LicenseRef-Element-Commercial
 * Please see LICENSE files in the repository root for full details.
 */

// Only navigation metadata belongs here. The composers already handle saving
// their drafts independently for each room and thread before unload.
interface TabletView {
    userId: string | null;
    roomId: string | null;
    listOpen: boolean;
    threadId?: string;
    scroll?: { top: number; token?: string; offset?: number };
}

function getScrollPanel({ listOpen, threadId }: TabletView): HTMLElement | undefined {
    if (listOpen) {
        return Array.from(document.querySelectorAll<HTMLElement>("#left-panel *")).find(
            (node) => node.scrollHeight > node.clientHeight && /auto|scroll/.test(getComputedStyle(node).overflowY),
        );
    }
    const selector = threadId ? ".mx_ThreadView" : ".mx_RoomView_body";
    return document.querySelector<HTMLElement>(selector + " .mx_ScrollPanel") ?? undefined;
}

export function saveTabletView(view: TabletView): void {
    const panel = getScrollPanel(view);
    if (panel && (view.listOpen || panel.scrollHeight - panel.clientHeight - panel.scrollTop > 2)) {
        const y = panel.getBoundingClientRect().top;
        const anchor = Array.from(panel.querySelectorAll<HTMLElement>("[data-scroll-tokens]")).find(
            (tile) => tile.getBoundingClientRect().bottom > y,
        );
        view.scroll = {
            top: panel.scrollTop,
            token: anchor?.dataset.scrollTokens?.split(",")[0],
            offset: anchor && anchor.getBoundingClientRect().top - y,
        };
    }
    history.replaceState({ ...history.state, mxTabletView: { ...view, hash: location.hash } }, "");
}

export function takeTabletView(userId: string | null, roomId: string | null): TabletView | undefined {
    const view = history.state?.mxTabletView;
    if (!view || view.roomId !== roomId) return;
    const { mxTabletView, ...rest } = history.state;
    history.replaceState(rest, "");
    if (mxTabletView.hash === location.hash && view.userId === userId) return view;
}

// Timelines mount asynchronously. Stop as soon as the reader interacts, even
// if the original event is no longer available or the network is slow.
export function restoreTabletScroll(view: TabletView, signal: AbortSignal): void {
    const position = view.scroll;
    if (!position || signal.aborted) return;
    const observer = new MutationObserver(() => request());
    let frame = 0;
    let activePanel: HTMLElement | undefined;
    const stop = (): void => {
        observer.disconnect();
        activePanel?.removeEventListener("scroll", request);
        window.clearTimeout(timeout);
        window.cancelAnimationFrame(frame);
    };
    const timeout = window.setTimeout(stop, 8000);
    const request = (): void => {
        if (frame) return;
        frame = window.requestAnimationFrame(() => {
            frame = 0;
            const panel = getScrollPanel(view);
            if (!panel?.clientHeight) return;
            // Initial decryption and read-marker placement may move the
            // timeline again after its first paint. Keep the saved anchor
            // until the first input, or at most until the startup deadline.
            if (panel !== activePanel) {
                activePanel?.removeEventListener("scroll", request);
                activePanel = panel;
                panel.addEventListener("scroll", request);
            }
            if (position.top <= 1) {
                if (panel.scrollTop > 1) panel.scrollTop = 0;
                return;
            }
            if (position.token) {
                const anchor = Array.from(panel.querySelectorAll<HTMLElement>("[data-scroll-tokens]")).find(
                    (tile) => tile.dataset.scrollTokens?.split(",").includes(position.token!),
                );
                if (anchor) {
                    const delta = anchor.getBoundingClientRect().top - panel.getBoundingClientRect().top - (position.offset ?? 0);
                    if (Math.abs(delta) > 1) panel.scrollTop += delta;
                    return;
                }
            }
            if (panel.scrollHeight - panel.clientHeight >= position.top) {
                if (Math.abs(panel.scrollTop - position.top) > 1) panel.scrollTop = position.top;
            }
        });
    };
    signal.addEventListener("abort", stop, { once: true });
    observer.observe(document.body, { childList: true, subtree: true });
    request();
}

// A sync can populate the SDK before RoomView has consumed its initial state.
// Wait for the timeline to mount so that it cannot overwrite our panel selection.
export function waitForRoomTimeline(container: HTMLElement, signal: AbortSignal): Promise<boolean> {
    return new Promise((resolve) => {
        const finish = (ready: boolean): void => {
            observer.disconnect();
            window.clearTimeout(timeout);
            resolve(ready);
        };
        const check = (): void => {
            if (container.querySelector(".mx_RoomView_body .mx_ScrollPanel, .mx_ThreadView")) finish(true);
        };
        const observer = new MutationObserver(check);
        const timeout = window.setTimeout(() => finish(false), 15000);
        signal.addEventListener("abort", () => finish(false), { once: true });
        observer.observe(container, { childList: true, subtree: true });
        check();
    });
}
