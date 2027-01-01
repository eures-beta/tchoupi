/*
Copyright 2024 New Vector Ltd.
Copyright 2015-2022 The Matrix.org Foundation C.I.C.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only OR LicenseRef-Element-Commercial
Please see LICENSE files in the repository root for full details.
*/

import React, { type ClipboardEvent } from "react";
import {
    ClientEvent,
    type MatrixClient,
    type MatrixEvent,
    RoomStateEvent,
    type MatrixError,
    type IUsageLimit,
    type SyncStateData,
    SyncState,
    EventType,
    ProfileKeyTimezone,
    ProfileKeyMSC4175Timezone,
} from "matrix-js-sdk/src/matrix";
import { type MatrixCall } from "matrix-js-sdk/src/webrtc/call";
import classNames from "classnames";
import { GroupView, SeparatorView, Panel, LeftResizablePanelView } from "@element-hq/web-shared-components";

import { isOnlyCtrlOrCmdKeyEvent, Key } from "../../Keyboard";
import PageTypes from "../../PageTypes";
import MediaDeviceHandler from "../../MediaDeviceHandler";
import { _t } from "../../languageHandler";
import UIStore from "../../stores/UIStore";
import dis from "../../dispatcher/dispatcher";
import { type IMatrixClientCreds } from "../../utils/createMatrixClient";
import SettingsStore from "../../settings/SettingsStore";
import { SettingLevel } from "../../settings/SettingLevel";
import PlatformPeg from "../../PlatformPeg";
import { hideToast as hideServerLimitToast, showToast as showServerLimitToast } from "../../toasts/ServerLimitToast";
import { Action } from "../../dispatcher/actions";
import { type ActionPayload } from "../../dispatcher/payloads";
import { RightPanelPhases } from "../../stores/right-panel/RightPanelStorePhases";
import LeftPanel from "./LeftPanel";
import { type ViewRoomDeltaPayload } from "../../dispatcher/payloads/ViewRoomDeltaPayload";
import NonUrgentToastContainer from "./NonUrgentToastContainer";
import { type IOOBData, type IThreepidInvite } from "../../stores/ThreepidInviteStore";
import Modal from "../../Modal";
import { getKeyBindingsManager } from "../../KeyBindingsManager";
import { type IOpts } from "../../createRoom";
import SpacePanel from "../views/spaces/SpacePanel";
import { LegacyCallHandlerEvent } from "../../LegacyCallHandler";
import AudioFeedArrayForLegacyCall from "../views/voip/AudioFeedArrayForLegacyCall";
import { OwnProfileStore } from "../../stores/OwnProfileStore";
import { UPDATE_EVENT } from "../../stores/AsyncStore";
import { RoomView } from "./RoomView";
import ToastContainer from "./ToastContainer";
import UserView from "./UserView";
import { mediaFromMxc } from "../../customisations/Media";
import { UserTab } from "../views/dialogs/UserTab";
import { type OpenToTabPayload } from "../../dispatcher/payloads/OpenToTabPayload";
import { TimelineRenderingType } from "../../contexts/RoomContext";
import { KeyBindingAction } from "../../accessibility/KeyboardShortcuts";
import { type SwitchSpacePayload } from "../../dispatcher/payloads/SwitchSpacePayload";
import LeftPanelLiveShareWarning from "../views/beacon/LeftPanelLiveShareWarning";
import HomePage from "./HomePage";
import { PipContainer } from "./PipContainer";
import { fetchInitialEvent } from "../../utils/EventUtils";
import { restoreTabletScroll, saveTabletView, takeTabletView, waitForRoomTimeline } from "../../utils/TabletRefresh";
import { monitorSyncedPushRules } from "../../utils/pushRules/monitorSyncedPushRules";
import { MatrixClientContextProvider } from "./MatrixClientContextProvider";
import { Landmark, LandmarkNavigation } from "../../accessibility/LandmarkNavigation";
import { ModuleApi } from "../../modules/Api.ts";
import { SDKContext } from "../../contexts/SDKContext.ts";
import { ResizerViewModel } from "../../viewmodels/structures/ResizerViewModel.ts";

// We need to fetch each pinned message individually (if we don't already have it)
// so each pinned message may trigger a request. Limit the number per room for sanity.
// NB. this is just for server notices rather than pinned messages in general.
const MAX_PINNED_NOTICES_PER_ROOM = 2;

// Used to find the closest inputable thing. Because of how our composer works,
// your caret might be within a paragraph/font/div/whatever within the
// contenteditable rather than directly in something inputable.
function getInputableElement(el: HTMLElement): HTMLElement | null {
    return el.closest("input, textarea, select, [contenteditable=true]");
}

interface IProps {
    matrixClient: MatrixClient;
    // Called with the credentials of a registered user (if they were a ROU that
    // transitioned to PWLU)
    onRegistered: (this: void, credentials: IMatrixClientCreds) => Promise<MatrixClient>;
    hideToSRUsers: boolean;

    page_type?: string;
    threepidInvite?: IThreepidInvite;
    roomOobData?: IOOBData;
    currentRoomId: string | null;
    currentUserId: string | null;
    justRegistered?: boolean;
    roomJustCreatedOpts?: IOpts;
    forceTimeline?: boolean; // see props on MatrixChat
}

interface IState {
    syncErrorData?: SyncStateData;
    usageLimitDismissed: boolean;
    usageLimitEventContent?: IUsageLimit;
    usageLimitEventTs?: number;
    refreshReady: boolean;
    roomListOpen: boolean;
    useCompactLayout: boolean;
    activeCalls: Array<MatrixCall>;
    backgroundImage?: string;
}

/**
 * This is what our MatrixChat shows when we are logged in. The precise view is
 * determined by the page_type property.
 *
 * Currently, it's very tightly coupled with MatrixChat. We should try to do
 * something about that.
 *
 * Components mounted below us can access the matrix client via the react context.
 */
class LoggedInView extends React.Component<IProps, IState> {
    public static displayName = "LoggedInView";

    protected readonly _matrixClient: MatrixClient;
    protected readonly _roomView: React.RefObject<RoomView | null>;
    protected layoutWatcherRef?: string;
    protected compactLayoutWatcherRef?: string;
    protected backgroundImageWatcherRef?: string;
    protected timezoneProfileUpdateRef?: string[];

    private resizerViewModel?: ResizerViewModel;

    public static contextType = SDKContext;
    declare public context: React.ContextType<typeof SDKContext>;

    public constructor(props: IProps, context: React.ContextType<typeof SDKContext>) {
        super(props, context);

        this.state = {
            refreshReady: false,
            roomListOpen: false,
            syncErrorData: undefined,
            // use compact timeline view
            useCompactLayout: SettingsStore.getValue("useCompactLayout"),
            usageLimitDismissed: false,
            activeCalls: context.legacyCallHandler.getAllActiveCalls(),
        };

        // stash the MatrixClient in case we log out before we are unmounted
        this._matrixClient = this.props.matrixClient;

        void MediaDeviceHandler.loadDevices();

        this._roomView = React.createRef();
    }

    private readonly refreshButton = React.createRef<HTMLButtonElement>();
    private pullStart?: { x: number; y: number; threshold: number; target: Element };

    // Chrome on some tablets never forwards overscroll from the nested timeline
    // to the document. Observe the gesture without consuming normal scrolling.
    private readonly onPullStart = (event: React.TouchEvent<HTMLDivElement>): void => {
        this.cancelPull();
        if (
            event.touches.length !== 1 ||
            !this.refreshButton.current?.offsetWidth ||
            this.state.activeCalls.length ||
            Modal.hasDialogs() ||
            // UIStore exposes dimensions but not pinch zoom.
            // oxlint-disable-next-line no-restricted-properties
            (window.visualViewport?.scale ?? 1) !== 1
        ) return;
        const target = event.target;
        if (
            !(target instanceof Element) ||
            !target.closest("#left-panel, .mx_RoomView_wrapper, .mx_MatrixChat_mobileBar") ||
            target.closest("input, textarea, [contenteditable], [role=slider], .mx_MessageComposer")
        ) return;

        // The fixed header is always available, even deep in history. Inside
        // a scrollable pane, pay off the scroll distance first. Only a
        // deliberate extra pull beyond the top can arm a refresh.
        let remaining = 0;
        for (let node: Element | null = target; node && node !== event.currentTarget; node = node.parentElement) {
            if (node.scrollTop > 1) remaining += node.scrollTop;
        }
        const touch = event.touches[0];
        this.pullStart = { x: touch.clientX, y: touch.clientY, threshold: remaining ? remaining + 160 : 96, target };
    };

    private readonly onPullMove = (event: React.TouchEvent<HTMLDivElement>): void => {
        if (!this.pullStart) return;
        if (event.touches.length !== 1) return this.cancelPull();
        const touch = event.touches[0];
        const dy = touch.clientY - this.pullStart.y;
        const dx = Math.abs(touch.clientX - this.pullStart.x);
        if (dy < -8 || (dx > 12 && dx > dy)) return this.cancelPull();
        let ready = dy >= this.pullStart.threshold && dy > dx * 2;
        for (let node: Element | null = this.pullStart.target; ready && node && node !== event.currentTarget; node = node.parentElement) {
            if (node.scrollTop > 1) ready = false;
        }
        if (ready !== this.state.refreshReady) this.setState({ refreshReady: ready });
    };

    private readonly cancelPull = (): void => {
        this.pullStart = undefined;
        if (this.state.refreshReady) this.setState({ refreshReady: false });
    };

    private readonly refreshView = (): void => {
        if (!this.refreshButton.current?.offsetWidth || Modal.hasDialogs()) return;
        const roomId = this.props.currentRoomId;
        const panel = this.context.rightPanelStore;
        const card = roomId && panel.isOpenForRoom(roomId) ? panel.currentCardForRoom(roomId) : undefined;
        saveTabletView({
            userId: this._matrixClient.getUserId(),
            roomId,
            listOpen: this.state.roomListOpen,
            threadId: card?.phase === RightPanelPhases.ThreadView ? card.state?.threadHeadEvent?.getId() : undefined,
        });
        PlatformPeg.get()?.reload();
    };

    private restoration?: AbortController;

    private readonly resumeView = async (): Promise<void> => {
        const roomId = this.props.currentRoomId;
        const client = this._matrixClient;
        // The URL and room ID can be known well before the first sync has
        // hydrated the room and the panel store. Consume the entry only then.
        if (roomId && (!client.getRoom(roomId) || !client.isInitialSyncComplete())) return;
        const view = takeTabletView(client.getUserId(), roomId);
        if (!view || !this.compactViewport.matches) return;
        const controller = (this.restoration = new AbortController());
        const { signal } = controller;
        const cancel = (): void => controller.abort();
        for (const type of ["pointerdown", "keydown", "wheel", "popstate"]) {
            window.addEventListener(type, cancel, { signal, once: true });
        }
        if (view.listOpen) this.setState({ roomListOpen: true });
        if (roomId && view.threadId) {
            const container = this.roomPane.current;
            if (!container || !(await waitForRoomTimeline(container, signal)) || signal.aborted) return;
            const panel = this.context.rightPanelStore;
            const room = client.getRoom(roomId);
            const id = view.threadId;
            const cached = room?.findEventById(id) ?? room?.getThread(id)?.rootEvent;
            // The thread root may be older than the initial sync window.
            const root = cached ?? await fetchInitialEvent(client, roomId, id).catch(() => null);
            if (signal.aborted || this.props.currentRoomId !== roomId || !root || root.getRoomId() !== roomId) return;
            panel.setCards([
                { phase: RightPanelPhases.ThreadPanel },
                { phase: RightPanelPhases.ThreadView, state: { threadHeadEvent: root } },
            ], false, roomId);
        }
        restoreTabletScroll(view, signal);
    };

    private readonly onPullEnd = (event: React.TouchEvent<HTMLDivElement>): void => {
        const refresh = this.pullStart && this.state.refreshReady && !event.touches.length;
        this.cancelPull();
        if (refresh) this.refreshView();
    };

    private readonly roomPane = React.createRef<HTMLDivElement>();
    private roomSelectionToken?: string;

    private pendingRoomSelection?: string;

    private readonly onRoomSelection = (payload: ActionPayload): void => {
        if (payload.action === Action.ActiveRoomChanged) {
            // The first visit since reload hydrates the saved panel only
            // during ActiveRoomChanged. Let all stores process it first.
            const selection = this.pendingRoomSelection;
            this.pendingRoomSelection = undefined;
            if (selection && selection === payload.newRoomId) {
                queueMicrotask(() => this.showSelectedRoom(selection));
            }
            return;
        }
        if (payload.action !== Action.ViewRoom || payload.metricsTrigger !== "RoomList" || !payload.room_id) return;
        this.restoration?.abort();
        this.dismissRoomList();
        this.pendingRoomSelection = payload.room_id === this.props.currentRoomId ? undefined : payload.room_id;
        this.showSelectedRoom(payload.room_id);
    };

    private showSelectedRoom(roomId: string): void {
        // The panel store remembers the last open card separately for each room.
        // Match the conversation container in _MainSplit.pcss, even when reselecting a room.
        const panel = this.context.rightPanelStore;
        const width = this.roomPane.current?.clientWidth;
        if (
            (this.compactViewport.matches || (width !== undefined && width > 0 && width < 900)) &&
            panel.currentCardForRoom(roomId).phase === RightPanelPhases.ThreadView
        ) {
            panel.hide(roomId);
        }
    }

    private readonly compactViewport = window.matchMedia("(max-width: 768px)");

    // Reserve one same-URL history entry. Chrome can then deliver system Back
    // before hash routing selects a different room. Never trap Back in the list.
    private readonly armRoomBack = (): void => {
        if (
            !this.compactViewport.matches ||
            this.state.roomListOpen ||
            this.props.page_type !== "room_view" ||
            !this.props.currentRoomId ||
            !location.hash.startsWith("#/room/") ||
            history.state?.mxRoomBack === "room"
        ) return;
        history.replaceState({ ...history.state, mxRoomBack: "list" }, "");
        history.pushState({ ...history.state, mxRoomBack: "room" }, "");
    };

    // Android Chrome can skip script-created history entries on consecutive
    // system Back presses. Handle its native close request while reading a
    // compact conversation. Browser history still handles toolbar navigation.
    private roomCloseWatcher?: EventTarget & { destroy(): void };

    private readonly syncRoomCloseWatcher = (): void => {
        const { CloseWatcher } = window as Window & {
            CloseWatcher?: new () => EventTarget & { destroy(): void };
        };
        if (
            !CloseWatcher ||
            !this.compactViewport.matches ||
            !window.matchMedia("(pointer: coarse)").matches ||
            this.state.roomListOpen ||
            this.props.page_type !== "room_view" ||
            !this.props.currentRoomId
        ) {
            this.roomCloseWatcher?.destroy();
            this.roomCloseWatcher = undefined;
            return;
        }
        if (this.roomCloseWatcher) return;
        this.roomCloseWatcher = new CloseWatcher();
        this.roomCloseWatcher.addEventListener("close", () => {
            this.roomCloseWatcher = undefined;
            const stayInRoom = this.backToParent();
            // The browser destroys a watcher after one close request.
            if (stayInRoom && this.roomPane.current) this.syncRoomCloseWatcher();
        });
    };

    private readonly onRoomBack = (event: PopStateEvent): void => {
        if (!this.compactViewport.matches || event.state?.mxRoomBack !== "list" || this.state.roomListOpen) return;
        if (!this.props.currentRoomId || this.props.page_type !== "room_view") return;
        if (this.backToParent()) this.armRoomBack();
    };

    private backToParent(): boolean {
        if (Modal.hasDialogs()) return true;
        const back = this._roomView.current?.compactThreadBack;
        if (back) {
            back.click();
            return true;
        }
        this.setState({ roomListOpen: true });
        return false;
    }

    private readonly dismissRoomList = (): void => {
        if (this.state.roomListOpen) this.setState({ roomListOpen: false });
    };

    public componentDidUpdate(previous: IProps, previousState: IState): void {
        this.syncRoomCloseWatcher();
        if (previousState.roomListOpen && !this.state.roomListOpen) this.armRoomBack();
        if (previous.currentRoomId !== this.props.currentRoomId || previous.page_type !== this.props.page_type) {
            this.restoration?.abort();
            this.dismissRoomList();
            this.armRoomBack();
            void this.resumeView();
        }
    }

    public componentDidMount(): void {
        window.addEventListener("hashchange", this.armRoomBack);
        window.addEventListener("popstate", this.onRoomBack);
        this.compactViewport.addEventListener("change", this.syncRoomCloseWatcher);
        this.syncRoomCloseWatcher();
        this.compactViewport.addEventListener("change", this.armRoomBack);
        this.armRoomBack();
        void this.resumeView();
        this.roomSelectionToken = dis.register(this.onRoomSelection);
        this.compactViewport.addEventListener("change", this.dismissRoomList);
        document.addEventListener("keydown", this.onNativeKeyDown, false);
        this.context.legacyCallHandler.addListener(LegacyCallHandlerEvent.CallState, this.onCallState);

        void this.updateServerNoticeEvents();

        this._matrixClient.on(ClientEvent.AccountData, this.onAccountData);
        // check push rules on start up as well
        void monitorSyncedPushRules(this._matrixClient.getAccountData(EventType.PushRules), this._matrixClient);
        this._matrixClient.on(ClientEvent.Sync, this.onSync);
        // Call `onSync` with the current state as well
        this.onSync(this._matrixClient.getSyncState(), null, this._matrixClient.getSyncStateData() ?? undefined);
        this._matrixClient.on(RoomStateEvent.Events, this.onRoomStateEvents);

        this.layoutWatcherRef = SettingsStore.watchSetting("layout", null, this.onCompactLayoutChanged);
        this.compactLayoutWatcherRef = SettingsStore.watchSetting(
            "useCompactLayout",
            null,
            this.onCompactLayoutChanged,
        );
        this.backgroundImageWatcherRef = SettingsStore.watchSetting(
            "RoomList.backgroundImage",
            null,
            this.refreshBackgroundImage,
        );

        this.timezoneProfileUpdateRef = [
            SettingsStore.watchSetting("userTimezonePublish", null, this.onTimezoneUpdate),
            SettingsStore.watchSetting("userTimezone", null, this.onTimezoneUpdate),
        ];
        // Call this initially to ensure that we set the correct timezone, if the
        // system time has changed between sessions.
        void this.onTimezoneUpdate();

        OwnProfileStore.instance.on(UPDATE_EVENT, this.refreshBackgroundImage);
        void this.refreshBackgroundImage();
    }

    private getResizerViewModel(): ResizerViewModel {
        if (!this.resizerViewModel) {
            this.resizerViewModel = new ResizerViewModel(this.context.callStore);
        }
        return this.resizerViewModel;
    }

    private disposeResizerViewModel(): void {
        this.resizerViewModel?.dispose();
        this.resizerViewModel = undefined;
    }

    private onTimezoneUpdate = async (): Promise<void> => {
        // TODO: In a future app release, remove support for legacy key.
        if (!SettingsStore.getValue("userTimezonePublish")) {
            // Ensure it's deleted
            try {
                await this._matrixClient.deleteExtendedProfileProperty(ProfileKeyMSC4175Timezone);
                await this._matrixClient.deleteExtendedProfileProperty(ProfileKeyTimezone);
            } catch (ex) {
                console.warn("Failed to delete timezone from user profile", ex);
            }
            return;
        }
        const currentTimezone =
            SettingsStore.getValue("userTimezone") ||
            // If the timezone is empty, then use the browser timezone.
            // eslint-disable-next-line new-cap
            Intl.DateTimeFormat().resolvedOptions().timeZone;
        if (!currentTimezone || typeof currentTimezone !== "string") {
            return;
        }
        try {
            await this._matrixClient.setExtendedProfileProperty(ProfileKeyTimezone, currentTimezone);
            await this._matrixClient.setExtendedProfileProperty(ProfileKeyMSC4175Timezone, currentTimezone);
        } catch (ex) {
            console.warn("Failed to update user profile with current timezone", ex);
        }
    };

    public componentWillUnmount(): void {
        this.restoration?.abort();
        window.removeEventListener("hashchange", this.armRoomBack);
        window.removeEventListener("popstate", this.onRoomBack);
        this.compactViewport.removeEventListener("change", this.syncRoomCloseWatcher);
        this.roomCloseWatcher?.destroy();
        this.compactViewport.removeEventListener("change", this.armRoomBack);
        if (this.roomSelectionToken) dis.unregister(this.roomSelectionToken);
        this.compactViewport.removeEventListener("change", this.dismissRoomList);
        document.removeEventListener("keydown", this.onNativeKeyDown, false);
        this.context.legacyCallHandler.removeListener(LegacyCallHandlerEvent.CallState, this.onCallState);
        this._matrixClient.removeListener(ClientEvent.AccountData, this.onAccountData);
        this._matrixClient.removeListener(ClientEvent.Sync, this.onSync);
        this._matrixClient.removeListener(RoomStateEvent.Events, this.onRoomStateEvents);
        OwnProfileStore.instance.off(UPDATE_EVENT, this.refreshBackgroundImage);
        SettingsStore.unwatchSetting(this.layoutWatcherRef);
        SettingsStore.unwatchSetting(this.compactLayoutWatcherRef);
        SettingsStore.unwatchSetting(this.backgroundImageWatcherRef);
        this.timezoneProfileUpdateRef?.forEach((s) => SettingsStore.unwatchSetting(s));
        this.disposeResizerViewModel();
    }

    private onCallState = (): void => {
        const activeCalls = this.context.legacyCallHandler.getAllActiveCalls();
        if (activeCalls === this.state.activeCalls) return;
        this.setState({ activeCalls });
    };

    private refreshBackgroundImage = async (): Promise<void> => {
        let backgroundImage = SettingsStore.getValue("RoomList.backgroundImage");
        if (backgroundImage) {
            // convert to http before going much further
            backgroundImage = mediaFromMxc(backgroundImage).srcHttp;
        } else {
            backgroundImage = OwnProfileStore.instance.getHttpAvatarUrl();
        }
        this.setState({ backgroundImage: backgroundImage ?? undefined });
    };

    public canResetTimelineInRoom = (_roomId: string): boolean => {
        if (!this._roomView.current) {
            return true;
        }
        return this._roomView.current.canResetTimeline();
    };

    private onAccountData = (event: MatrixEvent): void => {
        if (event.getType() === "m.ignored_user_list") {
            dis.dispatch({ action: "ignore_state_changed" });
        }
        void monitorSyncedPushRules(event, this._matrixClient);
    };

    private onCompactLayoutChanged = (): void => {
        this.setState({
            useCompactLayout: SettingsStore.getValue("useCompactLayout"),
        });
    };

    private onSync = (syncState: SyncState | null, oldSyncState: SyncState | null, data?: SyncStateData): void => {
        if (syncState === SyncState.Prepared || syncState === SyncState.Syncing) void this.resumeView();
        const oldErrCode = (this.state.syncErrorData?.error as MatrixError)?.errcode;
        const newErrCode = (data?.error as MatrixError)?.errcode;
        if (syncState === oldSyncState && oldErrCode === newErrCode) return;

        const syncErrorData = syncState === SyncState.Error ? data : undefined;
        this.setState({
            syncErrorData,
        });

        if (oldSyncState === SyncState.Prepared && syncState === SyncState.Syncing) {
            void this.updateServerNoticeEvents();
        } else {
            this.calculateServerLimitToast(syncErrorData, this.state.usageLimitEventContent);
        }
    };

    private onRoomStateEvents = (ev: MatrixEvent): void => {
        const serverNoticeList = this.context.roomListStore.getServerNoticeRooms();
        if (serverNoticeList.some((r) => r.roomId === ev.getRoomId())) {
            void this.updateServerNoticeEvents();
        }
    };

    private onUsageLimitDismissed = (): void => {
        this.setState({
            usageLimitDismissed: true,
        });
    };

    private calculateServerLimitToast(syncError: IState["syncErrorData"], usageLimitEventContent?: IUsageLimit): void {
        const error = (syncError?.error as MatrixError)?.errcode === "M_RESOURCE_LIMIT_EXCEEDED";
        if (error) {
            usageLimitEventContent = (syncError?.error as MatrixError)?.data as IUsageLimit;
        }

        // usageLimitDismissed is true when the user has explicitly hidden the toast
        // and it will be reset to false if a *new* usage alert comes in.
        if (usageLimitEventContent && !this.state.usageLimitDismissed) {
            showServerLimitToast(
                usageLimitEventContent.limit_type,
                this.onUsageLimitDismissed,
                usageLimitEventContent.admin_contact,
                error,
            );
        } else {
            hideServerLimitToast();
        }
    }

    private updateServerNoticeEvents = async (): Promise<void> => {
        const serverNoticeList = this.context.roomListStore.getServerNoticeRooms();
        if (!serverNoticeList.length) return;

        const events: MatrixEvent[] = [];
        let pinnedEventTs = 0;
        for (const room of serverNoticeList) {
            const pinStateEvent = room.currentState.getStateEvents("m.room.pinned_events", "");

            if (!pinStateEvent || !pinStateEvent.getContent().pinned) continue;
            pinnedEventTs = pinStateEvent.getTs();

            const pinnedEventIds = pinStateEvent.getContent().pinned.slice(0, MAX_PINNED_NOTICES_PER_ROOM);
            for (const eventId of pinnedEventIds) {
                const timeline = await this._matrixClient.getEventTimeline(room.getUnfilteredTimelineSet(), eventId);
                const event = timeline?.getEvents().find((ev) => ev.getId() === eventId);
                if (event) events.push(event);
            }
        }

        if (pinnedEventTs && this.state.usageLimitEventTs && this.state.usageLimitEventTs > pinnedEventTs) {
            // We've processed a newer event than this one, so ignore it.
            return;
        }

        const usageLimitEvent = events.find((e) => {
            return (
                e &&
                e.getType() === "m.room.message" &&
                e.getContent()["server_notice_type"] === "m.server_notice.usage_limit_reached"
            );
        });
        const usageLimitEventContent = usageLimitEvent?.getContent<IUsageLimit>();
        this.calculateServerLimitToast(this.state.syncErrorData, usageLimitEventContent);
        this.setState({
            usageLimitEventContent,
            usageLimitEventTs: pinnedEventTs,
            // This is a fresh toast, we can show toasts again
            usageLimitDismissed: false,
        });
    };

    private onPaste = (ev: ClipboardEvent): void => {
        const element = ev.target as HTMLElement;
        const inputableElement = getInputableElement(element);
        if (inputableElement === document.activeElement) return; // nothing to do

        if (inputableElement?.focus) {
            inputableElement.focus();
        } else {
            const inThread = !!document.activeElement?.closest(".mx_ThreadView");
            // refocusing during a paste event will make the paste end up in the newly focused element,
            // so dispatch synchronously before paste happens
            dis.dispatch(
                {
                    action: Action.FocusSendMessageComposer,
                    context: inThread ? TimelineRenderingType.Thread : TimelineRenderingType.Room,
                },
                true,
            );
        }
    };

    /*
    SOME HACKERY BELOW:
    React optimizes event handlers, by always attaching only 1 handler to the document for a given type.
    It then internally determines the order in which React event handlers should be called,
    emulating the capture and bubbling phases the DOM also has.

    But, as the native handler for React is always attached on the document,
    it will always run last for bubbling (first for capturing) handlers,
    and thus React basically has its own event phases, and will always run
    after (before for capturing) any native other event handlers (as they tend to be attached last).

    So ideally one wouldn't mix React and native event handlers to have bubbling working as expected,
    but we do need a native event handler here on the document,
    to get keydown events when there is no focused element (target=body).

    We also do need bubbling here to give child components a chance to call `stopPropagation()`,
    for keydown events it can handle itself, and shouldn't be redirected to the composer.

    So we listen with React on this component to get any events on focused elements, and get bubbling working as expected.
    We also listen with a native listener on the document to get keydown events when no element is focused.
    Bubbling is irrelevant here as the target is the body element.
    */
    private onReactKeyDown = (ev: React.KeyboardEvent): void => {
        if (ev.key === "Escape" && this.state.roomListOpen && !ev.defaultPrevented) {
            this.dismissRoomList();
            ev.stopPropagation();
            return;
        }
        // events caught while bubbling up on the root element
        // of this component, so something must be focused.
        this.onKeyDown(ev);
    };

    private onNativeKeyDown = (ev: KeyboardEvent): void => {
        // only pass this if there is no focused element.
        // if there is, onKeyDown will be called by the
        // react keydown handler that respects the react bubbling order.
        if (ev.target === document.body) {
            this.onKeyDown(ev);
        }
    };

    private onKeyDown = (ev: React.KeyboardEvent | KeyboardEvent): void => {
        let handled = false;

        const roomAction = getKeyBindingsManager().getRoomAction(ev);
        switch (roomAction) {
            case KeyBindingAction.DismissReadMarker: {
                const nativeEvent = "nativeEvent" in ev ? ev.nativeEvent : ev;
                if (ev.defaultPrevented || nativeEvent.isComposing || Modal.hasDialogs() || this.state.roomListOpen) {
                    break;
                }
                const back = this._roomView.current?.compactThreadBack;
                if (back) {
                    if (!ev.repeat) back.click();
                    handled = true;
                }
                break;
            }
            case KeyBindingAction.ScrollUp:
            case KeyBindingAction.ScrollDown:
            case KeyBindingAction.JumpToFirstMessage:
            case KeyBindingAction.JumpToLatestMessage:
                // pass the event down to the scroll panel
                this.onScrollKeyPressed(ev);
                handled = true;
                break;
            case KeyBindingAction.SearchInRoom:
                dis.fire(Action.FocusMessageSearch);
                handled = true;
                break;
        }
        if (handled) {
            ev.stopPropagation();
            ev.preventDefault();
            return;
        }

        const navAction = getKeyBindingsManager().getNavigationAction(ev);
        switch (navAction) {
            case KeyBindingAction.NextLandmark:
            case KeyBindingAction.PreviousLandmark:
                LandmarkNavigation.findAndFocusNextLandmark(
                    Landmark.MESSAGE_COMPOSER_OR_HOME,
                    navAction === KeyBindingAction.PreviousLandmark,
                );
                handled = true;
                break;
            case KeyBindingAction.FilterRooms:
                dis.fire(Action.OpenSpotlight);
                handled = true;
                break;
            case KeyBindingAction.ToggleUserMenu:
                dis.fire(Action.ToggleUserMenu);
                handled = true;
                break;
            case KeyBindingAction.ShowKeyboardSettings:
                dis.dispatch<OpenToTabPayload>({
                    action: Action.ViewUserSettings,
                    initialTabId: UserTab.Keyboard,
                });
                handled = true;
                break;
            case KeyBindingAction.GoToHome:
                // even if we cancel because there are modals open, we still
                // handled it: nothing else should happen.
                handled = true;
                if (Modal.hasDialogs()) {
                    return;
                }
                dis.dispatch({
                    action: Action.ViewHomePage,
                });
                break;
            case KeyBindingAction.ToggleSpacePanel:
                dis.fire(Action.ToggleSpacePanel);
                handled = true;
                break;
            case KeyBindingAction.ToggleRoomSidePanel:
                if (this.props.page_type === "room_view") {
                    this.context.rightPanelStore.togglePanel(null);
                    handled = true;
                }
                break;
            case KeyBindingAction.SelectPrevRoom:
                dis.dispatch<ViewRoomDeltaPayload>({
                    action: Action.ViewRoomDelta,
                    delta: -1,
                    unread: false,
                });
                handled = true;
                break;
            case KeyBindingAction.SelectNextRoom:
                dis.dispatch<ViewRoomDeltaPayload>({
                    action: Action.ViewRoomDelta,
                    delta: 1,
                    unread: false,
                });
                handled = true;
                break;
            case KeyBindingAction.SelectPrevUnreadRoom:
                dis.dispatch<ViewRoomDeltaPayload>({
                    action: Action.ViewRoomDelta,
                    delta: -1,
                    unread: true,
                });
                break;
            case KeyBindingAction.SelectNextUnreadRoom:
                dis.dispatch<ViewRoomDeltaPayload>({
                    action: Action.ViewRoomDelta,
                    delta: 1,
                    unread: true,
                });
                break;
            case KeyBindingAction.PreviousVisitedRoomOrSpace:
                PlatformPeg.get()?.navigateForwardBack(true);
                handled = true;
                break;
            case KeyBindingAction.NextVisitedRoomOrSpace:
                PlatformPeg.get()?.navigateForwardBack(false);
                handled = true;
                break;
        }

        // Handle labs actions here, as they apply within the same scope
        if (!handled) {
            const labsAction = getKeyBindingsManager().getLabsAction(ev);
            switch (labsAction) {
                case KeyBindingAction.ToggleHiddenEventVisibility: {
                    const hiddenEventVisibility = SettingsStore.getValueAt(
                        SettingLevel.DEVICE,
                        "showHiddenEventsInTimeline",
                        undefined,
                        false,
                    );
                    void SettingsStore.setValue(
                        "showHiddenEventsInTimeline",
                        null,
                        SettingLevel.DEVICE,
                        !hiddenEventVisibility,
                    );
                    handled = true;
                    break;
                }
            }
        }

        if (
            !handled &&
            PlatformPeg.get()?.overrideBrowserShortcuts() &&
            ev.code.startsWith("Digit") &&
            ev.code !== "Digit0" && // this is the shortcut for reset zoom, don't override it
            isOnlyCtrlOrCmdKeyEvent(ev)
        ) {
            dis.dispatch<SwitchSpacePayload>({
                action: Action.SwitchSpace,
                num: parseInt(ev.code.slice(5), 10), // Cut off the first 5 characters - "Digit"
            });
            handled = true;
        }

        if (handled) {
            ev.stopPropagation();
            ev.preventDefault();
            return;
        }

        const isModifier = ev.key === Key.ALT || ev.key === Key.CONTROL || ev.key === Key.META || ev.key === Key.SHIFT;
        if (!isModifier && !ev.ctrlKey && !ev.metaKey) {
            // The above condition is crafted to _allow_ characters with Shift
            // already pressed (but not the Shift key down itself).
            const isClickShortcut = ev.target !== document.body && (ev.key === Key.SPACE || ev.key === Key.ENTER);

            // We explicitly allow alt to be held due to it being a common accent modifier.
            // XXX: Forwarding Dead keys in this way does not work as intended but better to at least
            // move focus to the composer so the user can re-type the dead key correctly.
            const isPrintable = ev.key.length === 1 || ev.key === "Dead";

            // If the user is entering a printable character outside of an input field
            // redirect it to the composer for them.
            if (!isClickShortcut && isPrintable && !getInputableElement(ev.target as HTMLElement)) {
                const inThread = !!document.activeElement?.closest(".mx_ThreadView");
                // synchronous dispatch so we focus before key generates input
                dis.dispatch(
                    {
                        action: Action.FocusSendMessageComposer,
                        context: inThread ? TimelineRenderingType.Thread : TimelineRenderingType.Room,
                    },
                    true,
                );
                ev.stopPropagation();
                // we should *not* preventDefault() here as that would prevent typing in the now-focused composer
            }
        }
    };

    /**
     * dispatch a page-up/page-down/etc to the appropriate component
     * @param {Object} ev The key event
     */
    private onScrollKeyPressed = (ev: React.KeyboardEvent | KeyboardEvent): void => {
        this._roomView.current?.handleScrollKey(ev);
    };

    public render(): React.ReactNode {
        let pageElement;

        const moduleRenderer = this.props.page_type
            ? ModuleApi.instance.navigation.locationRenderers.get(this.props.page_type)
            : undefined;

        switch (this.props.page_type) {
            case PageTypes.RoomView:
                pageElement = (
                    <RoomView
                        ref={this._roomView}
                        onRegistered={this.props.onRegistered}
                        threepidInvite={this.props.threepidInvite}
                        oobData={this.props.roomOobData}
                        key={this.props.currentRoomId || "roomview"}
                        justCreatedOpts={this.props.roomJustCreatedOpts}
                        forceTimeline={this.props.forceTimeline}
                    />
                );
                break;

            case PageTypes.HomePage:
                pageElement = <HomePage justRegistered={this.props.justRegistered} />;
                break;

            case PageTypes.UserView:
                if (!!this.props.currentUserId) {
                    pageElement = (
                        <UserView userId={this.props.currentUserId} resizeNotifier={this.context.resizeNotifier} />
                    );
                }
                break;
            default: {
                if (moduleRenderer) {
                    // Since the view will be removed, remove the vm as well
                    this.disposeResizerViewModel();
                    pageElement = moduleRenderer();
                } else {
                    console.warn(`Couldn't render page type "${this.props.page_type}"`);
                }
            }
        }

        const wrapperClasses = classNames({
            mx_MatrixChat_wrapper: true,
            mx_MatrixChat_useCompactLayout: this.state.useCompactLayout,
        });
        const bodyClasses = classNames({
            "mx_MatrixChat": true,
            "mx_MatrixChat_roomsOpen": this.state.roomListOpen,
            "mx_MatrixChat--with-avatar": this.state.backgroundImage,
        });

        const leftPanelWrapperClasses = classNames("mx_LeftPanel_wrapper");

        const audioFeedArraysForCalls = this.state.activeCalls.map((call) => {
            return <AudioFeedArrayForLegacyCall call={call} key={call.callId} />;
        });

        const leftPanel = (
            <div className="mx_LeftPanel_outerWrapper">
                <LeftPanelLiveShareWarning isMinimized={false} />
                <div className={leftPanelWrapperClasses}>
                    {!moduleRenderer && (
                        <div className="mx_LeftPanel_wrapper--user">
                            <LeftPanel isMinimized={false} resizeNotifier={this.context.resizeNotifier} />
                        </div>
                    )}
                </div>
            </div>
        );

        const roomView = (
            <div className="mx_RoomView_wrapper" ref={this.roomPane}>
                {pageElement}
            </div>
        );

        let content: React.ReactNode;
        const resizerViewModel = !moduleRenderer ? this.getResizerViewModel() : undefined;
        if (resizerViewModel && !moduleRenderer) {
            // Resizable layout with a draggable separator. The SpacePanel lives inside GroupView
            // (leftPanel omits it).
            content = (
                <GroupView vm={resizerViewModel}>
                    <SpacePanel />
                    <LeftResizablePanelView
                        vm={resizerViewModel}
                        className="mx_LeftPanel_panel"
                        minSize="200px"
                        maxSize="370px"
                        overlayOpen={this.state.roomListOpen}
                        defaultSize={UIStore.instance.windowWidth < 1100 ? "224px" : "370px"}
                    >
                        {leftPanel}
                    </LeftResizablePanelView>
                    <SeparatorView className="mx_Separator" vm={resizerViewModel} />
                    <Panel className="mx_LeftPanel_panel">{roomView}</Panel>
                </GroupView>
            );
        } else {
            // Fallback layout for a module's full-screen view (e.g. multiroom) which must not use the
            // resizable layout above. The ResizeHandle is dropped for module views, which manage their
            // own layout.
            content = (
                <>
                    <SpacePanel />
                    {leftPanel}
                    {roomView}
                </>
            );
        }

        return (
            <MatrixClientContextProvider client={this._matrixClient}>
                <div
                    onTouchStart={this.onPullStart}
                    onTouchMove={this.onPullMove}
                    onTouchEnd={this.onPullEnd}
                    onTouchCancel={this.cancelPull}
                    onPaste={this.onPaste}
                    onKeyDown={this.onReactKeyDown}
                    className={wrapperClasses}
                    aria-hidden={this.props.hideToSRUsers}
                >
                    <ToastContainer />
                    {resizerViewModel && (
                        <div className="mx_MatrixChat_mobileBar">
                            <button
                                type="button"
                                className="mx_MatrixChat_roomsToggle"
                                aria-expanded={this.state.roomListOpen}
                                aria-controls="left-panel"
                                onClick={() => this.setState(({ roomListOpen }) => ({ roomListOpen: !roomListOpen }))}
                            >
                                {this.state.roomListOpen ? _t("action|back") : _t("common|rooms")}
                            </button>
                            <button
                                type="button"
                                ref={this.refreshButton}
                                data-ready={this.state.refreshReady}
                                className="mx_MatrixChat_refresh"
                                onClick={this.refreshView}
                            >
                                {_t("action|refresh")}
                            </button>
                        </div>
                    )}
                    <div className={bodyClasses}>{content}</div>
                </div>
                <PipContainer />
                <NonUrgentToastContainer />
                {audioFeedArraysForCalls}
            </MatrixClientContextProvider>
        );
    }
}

export default LoggedInView;
