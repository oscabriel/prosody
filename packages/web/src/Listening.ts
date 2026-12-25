import type { Contents, Timeline } from "@prosody/domain/Reading/Copy";
import { Option } from "effect";
import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";

import { activeKindIn, copyUrl } from "./Copy.ts";
import type { HubShared } from "./HubContract.ts";
import {
	arrowDownIcon,
	chevUpIcon,
	contentsIcon,
	downloadIcon,
	keptIcon,
	moonIcon,
	nextChapIcon,
	pauseIcon,
	playIcon,
	prevChapIcon,
	skipAheadIcon,
	skipBackIcon,
} from "./Icons.ts";
import type { RoomPanel } from "./Model.ts";
import { keepingOf, KEPT_ONCE_SYNCED } from "./Moves.ts";
import { percentOf, sizeIn } from "./OnDevice.ts";
import { isGoing, isUnderway } from "./Passages.ts";
import { Listen, PLAYER, Scrub, SKIP_AHEAD, SKIP_BACK } from "./Player.ts";
import { RoomMessage } from "./RoomContract.ts";
import type { Room } from "./RoomContract.ts";
import { isOpen, openerId, panelId, sheetOpenerId } from "./RoomPanels.ts";
import { ariaBool, closeButtonView, fillOf, Flick } from "./RoomParts.ts";
import { bookEnd, chapterBeside, rewindFloorOf } from "./Rooms.ts";
import { SLEEP_CHOICES, sleepLabel, sleepTag } from "./RoomSleep.ts";
import { FASTEST, rateLabel, SLOWEST } from "./RoomUpdate.ts";
import { SpeechPhase } from "./SpeechModel.ts";
import { underwayLabel, voiceKeepOf } from "./SpeechView.ts";
import { chapterOf, entryOf, hasListeningPlace, titleOf } from "./Steps.ts";
import { alignedOf, lengthOf, sectionBounds, timeIn } from "./Timeline.ts";
import type { Stretch } from "./Timeline.ts";
import { coverView } from "./Ui.ts";
import { voiceUrlIn } from "./Voice.ts";

type H = Html.H<RoomMessage>;

const PRESETS: ReadonlyArray<number> = [0.8, 1, 1.25, 1.5, 1.75, 2];

export const clockOf = (seconds: number): string => {
	const whole = Math.max(0, Math.floor(seconds));
	const hours = Math.floor(whole / 3600);
	const minutes = Math.floor((whole % 3600) / 60);
	const rest = String(whole % 60).padStart(2, "0");

	return hours > 0
		? `${hours}:${String(minutes).padStart(2, "0")}:${rest}`
		: `${minutes}:${rest}`;
};

export const leftOf = (seconds: number): string => {
	const minutes = Math.max(1, Math.round(seconds / 60));

	if (minutes < 60) {
		return `${minutes}m left`;
	}

	const hours = Math.floor(minutes / 60);
	const rest = minutes % 60;

	return rest === 0 ? `${hours}h left` : `${hours}h ${rest}m left`;
};

export interface Hearing {
	readonly chapter: number;
	readonly title: string;
	readonly stretch: Stretch | undefined;
	readonly within: number;
	readonly length: number;
	readonly leftInChapter: number;
	readonly leftInBook: number;
}

const stretchOf = (
	room: Room,
	contents: Contents,
	timeline: Timeline
): Stretch | undefined => {
	const chapter = chapterOf(room, contents);

	if (isUnderway(room)) {
		return undefined;
	}

	return activeKindIn(room, contents) === "audio"
		? contents.chapters[chapter]
		: sectionBounds(
				alignedOf(timeline),
				contents.sections[chapter]?.path ?? ""
			);
};

export const hearingOf = (
	room: Room,
	contents: Contents,
	timeline: Timeline
): Hearing => {
	const chapter = chapterOf(room, contents);
	const stretch = stretchOf(room, contents, timeline);
	const time = Option.getOrElse(room.scrubbingTime, () => room.time);
	const rate = room.rate > 0 ? room.rate : 1;
	const length = stretch === undefined ? 0 : lengthOf(stretch);
	const within = stretch === undefined ? 0 : timeIn(stretch, time);

	return {
		chapter,
		title: titleOf(contents, chapter, activeKindIn(room, contents)),
		stretch,
		within,
		length,
		leftInChapter: Math.max(0, length - within) / rate,
		leftInBook:
			Math.max(
				0,
				bookEnd(contents, timeline, activeKindIn(room, contents)) - time
			) / rate,
	};
};

const audioTrackIn = (room: Room): number =>
	SpeechPhase.guards.Underway(room.speech.phase) ? room.speech.phase.track : 0;

const audioUrlOf = (room: Room, audio: string): string =>
	Option.getOrElse(voiceUrlIn(room), () =>
		copyUrl(
			room.work,
			`audio/${encodeURIComponent(audio)}${room.isKeptHere ? "?kept" : ""}`
		)
	);

export const audioView = (
	h: H,
	room: Room,
	contents: Contents,
	timeline: Timeline
) =>
	contents.audio !== null &&
	activeKindIn(room, contents) !== "text" &&
	h.audio
		.key(PLAYER)
		.id(PLAYER)
		.attrs({
			src: audioUrlOf(room, contents.audio),
			preload: "metadata",
			"data-resume-time": String(room.time),
			"data-rate": String(room.rate),
			"data-floor": String(rewindFloorOf(room, contents, timeline)),
			"data-track": String(audioTrackIn(room)),
		})
		.onMount(Listen());

const scrubberView = (h: H, id: string, label: string, hearing: Hearing) => {
	const max = Math.max(1, Math.round(hearing.length));
	const value = Math.min(max, Math.round(hearing.within));

	return h.div.class("scrubber-wrap").children(
		h.label.class("sr-only").attr("for", id).children(label),
		h.input
			.id(id)
			.class("scrubber")
			.attrs({
				type: "range",
				min: "0",
				max: String(max),
				step: "1",
				"aria-valuetext": `${clockOf(hearing.within)} of ${clockOf(hearing.length)}`,
				"data-start": String(hearing.stretch?.start ?? 0),
			})
			.value(String(value))
			.disabled(hearing.length <= 0)
			.style({ "--val": fillOf(value, max) })
			.onMount(Scrub())
	);
};

const playClassOf = (room: Room, large: boolean): string => {
	const size = large ? "play-btn play-btn-lg" : "play-btn";

	return room.audioStatus === "loading" ? `${size} is-loading` : size;
};

const playButtonView = (h: H, room: Room, large: boolean) =>
	h.button
		.class(playClassOf(room, large))
		.attrs({
			type: "button",
			"aria-busy": ariaBool(room.audioStatus === "loading"),
			"aria-label": isGoing(room) ? "Pause" : "Play",
		})
		.on("click", () =>
			isGoing(room) ? RoomMessage.ClickedPause() : RoomMessage.ClickedPlay()
		)
		.children(
			isGoing(room)
				? pauseIcon(h, large ? 24 : 20)
				: playIcon(h, large ? 24 : 20)
		);

const skipBackView = (h: H) =>
	h.button
		.class("icon-btn")
		.attrs({ type: "button", "aria-label": `Skip back ${SKIP_BACK} seconds` })
		.on("click", () => RoomMessage.ClickedSkip({ seconds: -SKIP_BACK }))
		.children(skipBackIcon(h));

const skipAheadView = (h: H) =>
	h.button
		.class("icon-btn")
		.attrs({
			type: "button",
			"aria-label": `Skip forward ${SKIP_AHEAD} seconds`,
		})
		.on("click", () => RoomMessage.ClickedSkip({ seconds: SKIP_AHEAD }))
		.children(skipAheadIcon(h));

const chapterButtonView = (
	h: H,
	to: number | undefined,
	label: string,
	icon: View.Input<RoomMessage>
) => {
	const button = h.button
		.class("icon-btn")
		.attrs({ type: "button", "aria-label": label })
		.disabled(to === undefined);

	return (
		to === undefined
			? button
			: button.on("click", () => RoomMessage.ClickedChapter({ index: to }))
	).children(icon);
};

const transportView = (
	h: H,
	room: Room,
	contents: Contents,
	timeline: Timeline,
	chapter: number
) =>
	h.div
		.class("audio-transport")
		.children(
			chapterButtonView(
				h,
				chapterBeside(
					contents,
					timeline,
					chapter,
					-1,
					activeKindIn(room, contents)
				),
				"Previous chapter",
				prevChapIcon(h)
			),
			skipBackView(h),
			playButtonView(h, room, true),
			skipAheadView(h),
			chapterButtonView(
				h,
				chapterBeside(
					contents,
					timeline,
					chapter,
					1,
					activeKindIn(room, contents)
				),
				"Next chapter",
				nextChapIcon(h)
			)
		);

const keepUtilityView = (
	h: H,
	hub: HubShared,
	room: Room,
	id: string,
	fromSheet: boolean
) => {
	const keeping = keepingOf(hub, room);

	const toMenu = RoomMessage.OpenedPanel({
		panel: "menu",
		fromPlayerSheet: fromSheet,
	});

	const voice = voiceKeepOf(room);

	if (keeping.kept !== undefined && voice === "keeping") {
		return h.button
			.id(id)
			.class("util-btn is-active")
			.attrs({ type: "button", "aria-label": "Keeping on this device" })
			.on("click", () => toMenu)
			.children(downloadIcon(h), h.span.children("Keeping…"));
	}

	if (keeping.kept !== undefined && voice !== "missing") {
		return h.button
			.id(id)
			.class("util-btn is-active")
			.attrs({ type: "button", "aria-label": "Kept on this device" })
			.on("click", () => toMenu)
			.children(
				h.span.class("util-ok").children(keptIcon(h, 18)),
				h.span.children(sizeIn(keeping.kept.bytes))
			);
	}

	if (Option.isSome(keeping.copying)) {
		const { done, of } = keeping.copying.value;

		return h.button
			.id(id)
			.class("util-btn is-active")
			.attrs({ type: "button", "aria-label": "Keeping on this device" })
			.on("click", () => toMenu)
			.children(
				downloadIcon(h),
				h.span.children(of > 0 ? `${percentOf(done, of)}%` : "Keeping…")
			);
	}

	return h.button
		.id(id)
		.class("util-btn")
		.attrs({
			type: "button",
			"aria-label": "Keep on this device",
			title: keeping.isUnsynced ? KEPT_ONCE_SYNCED : undefined,
		})
		.disabled(!keeping.canKeep && !keeping.isBusy)
		.on("click", () =>
			keeping.isBusy ? toMenu : RoomMessage.ClickedKeepCopy()
		)
		.children(downloadIcon(h), h.span.children("Keep"));
};

const utilitiesView = (
	h: H,
	hub: HubShared,
	room: Room,
	fromSheet: boolean
) => {
	const idOf = fromSheet ? sheetOpenerId : openerId;

	const open = (panel: RoomPanel): RoomMessage =>
		RoomMessage.OpenedPanel({ panel, fromPlayerSheet: fromSheet });

	return h.div.class("audio-utilities").children(
		h.button
			.id(idOf("speed"))
			.class("util-btn")
			.attrs({
				type: "button",
				"aria-label": `Playback speed ${rateLabel(room.rate)}`,
				"aria-expanded": ariaBool(isOpen(room, "speed")),
			})
			.on("click", () => open("speed"))
			.children(
				h.span.class("util-value tabular").children(rateLabel(room.rate)),
				h.span.children("Speed")
			),
		h.button
			.id(idOf("sleep"))
			.class(sleepLabel(room) === "Sleep" ? "util-btn" : "util-btn is-active")
			.attrs({
				type: "button",
				"aria-expanded": ariaBool(isOpen(room, "sleep")),
			})
			.on("click", () => open("sleep"))
			.children(moonIcon(h), h.span.children(sleepLabel(room))),
		h.button
			.id(idOf("toc"))
			.class("util-btn")
			.attrs({
				type: "button",
				"aria-expanded": ariaBool(isOpen(room, "toc")),
			})
			.on("click", () => open("toc"))
			.children(contentsIcon(h, 18), h.span.children("Contents")),
		keepUtilityView(
			h,
			hub,
			room,
			fromSheet ? sheetOpenerId("menu") : "room-keep",
			fromSheet
		)
	);
};

const readoutView = (h: H, room: Room, hearing: Hearing) => {
	const label = underwayLabel(room);

	return h.div
		.class("audio-times tabular", label !== undefined && "is-preparing")
		.children(
			label === undefined
				? [
						h.span.children(clockOf(hearing.within)),
						h.span.children(`${leftOf(hearing.leftInBook)} in book`),
						h.span.children(`-${clockOf(hearing.leftInChapter)}`),
					]
				: h.span.children(label)
		);
};

const bookLine = (hub: HubShared, room: Room): string => {
	const entry = Option.getOrUndefined(entryOf(hub, room.work));

	return [entry?.title ?? "", entry?.author ?? ""]
		.filter((part) => part !== "")
		.join(" · ");
};

const titleIn = (hub: HubShared, room: Room): string =>
	Option.getOrUndefined(entryOf(hub, room.work))?.title ?? "";

export const listeningView = (
	h: H,
	hub: HubShared,
	room: Room,
	contents: Contents,
	timeline: Timeline
) => {
	const hearing = hearingOf(room, contents, timeline);

	return [
		coverView(h, {
			work: room.work,
			title: titleIn(hub, room),
			hasCopy: contents.cover !== null,
			badges: [],
			extraClass: "audio-cover is-square",
		}),
		h.div
			.class("audio-stage-body")
			.children(
				h.div
					.class("audio-titles")
					.children(
						h.p
							.class("audio-kicker tabular")
							.children(
								`Chapter ${hearing.chapter + 1} of ${contents.chapters.length}`
							),
						h.h2
							.class("audio-chapter")
							.attr("dir", "auto")
							.children(hearing.title),
						h.p
							.class("audio-book")
							.attr("dir", "auto")
							.children(bookLine(hub, room))
					),
				h.div
					.class("audio-scrubber-block")
					.children(
						scrubberView(h, "audio-range", "Chapter timeline", hearing),
						readoutView(h, room, hearing)
					),
				transportView(h, room, contents, timeline, hearing.chapter),
				utilitiesView(h, hub, room, false)
			),
	];
};

export const offersBackToAudio = (room: Room): boolean =>
	hasListeningPlace(room) &&
	!room.isFollowing &&
	(room.isPlaying || Option.isNone(room.returnChapter));

export const isDockTucked = (room: Room): boolean =>
	!room.isPlaying && room.chromeHidden;

const backToAudioView = (h: H, room: Room) =>
	offersBackToAudio(room) &&
	h.button
		.class("dock-follow")
		.attrs({
			type: "button",
			"aria-label": "Back to audio",
			title: "Back to audio (F)",
		})
		.on("click", () => RoomMessage.ClickedBackToPlaying())
		.children(
			arrowDownIcon(h, 16),
			h.span.class("dock-follow-label").children("Back to audio")
		);

export const dockView = (
	h: H,
	room: Room,
	contents: Contents,
	timeline: Timeline,
	percent: string
) => {
	const hearing = hearingOf(room, contents, timeline);

	const toSheet = RoomMessage.OpenedPanel({
		panel: "player",
		fromPlayerSheet: false,
	});

	const measured =
		hearing.length > 0
			? `${clockOf(hearing.within)} · ${leftOf(hearing.leftInChapter)}${percent}`
			: "No aligned audio";

	const times = underwayLabel(room) ?? measured;

	return h.div
		.key("dock")
		.class(isDockTucked(room) ? "player-dock is-hidden" : "player-dock")
		.attrs({ role: "region", "aria-label": "Player" })
		.on("focusin", ({ within }) =>
			within ? undefined : RoomMessage.SetChromeHidden({ hidden: false })
		)
		.children(
			h.div.class("player-dock-card").children(
				h.div
					.class("dock-scrubber")
					.children(scrubberView(h, "dock-range", "Chapter progress", hearing)),
				h.div.class("dock-row").children(
					h.div
						.class("dock-transport")
						.children(
							skipBackView(h),
							playButtonView(h, room, false),
							skipAheadView(h)
						),
					h.button
						.id(openerId("player"))
						.class("dock-info")
						.attrs({
							type: "button",
							"aria-label": `Open full player. ${hearing.title}, ${times}`,
							"aria-expanded": ariaBool(isOpen(room, "player")),
						})
						.on("click", () => toSheet)
						.children(
							h.span
								.class("dock-chapter")
								.attr("dir", "auto")
								.children(hearing.title),
							h.span
								.class("dock-time tabular")
								.children(`${times}${sleepTag(room)}`)
						),
					h.div.class("dock-actions").children(
						backToAudioView(h, room),
						h.button
							.id(openerId("speed"))
							.class("icon-btn rate-pill tabular")
							.attrs({
								type: "button",
								"aria-label": `Playback speed ${rateLabel(room.rate)}`,
								"aria-expanded": ariaBool(isOpen(room, "speed")),
							})
							.on("click", () =>
								RoomMessage.OpenedPanel({
									panel: "speed",
									fromPlayerSheet: false,
								})
							)
							.children(rateLabel(room.rate)),
						h.button
							.class("icon-btn dock-expand-chevron")
							.attrs({ type: "button", "aria-label": "Open full player" })
							.on("click", () => toSheet)
							.children(chevUpIcon(h))
					)
				)
			)
		);
};

export const playerSheetView = (
	h: H,
	hub: HubShared,
	room: Room,
	contents: Contents,
	timeline: Timeline
) => {
	const hearing = hearingOf(room, contents, timeline);

	return h.section
		.key("player")
		.id(panelId("player"))
		.class("sheet-bottom")
		.attrs({ role: "dialog", "aria-label": "Audio player" })
		.children(
			h.div
				.class("sheet-top")
				.onMount(Flick())
				.children(
					h.div.class("sheet-grabber").attr("aria-hidden", "true"),
					h.div
						.class("sheet-head")
						.children(
							h.h2.class("sheet-title").children("Now listening"),
							closeButtonView(h, "Collapse player")
						)
				),
			h.div.class("sheet-body player-sheet-body").children(
				coverView(h, {
					work: room.work,
					title: titleIn(hub, room),
					hasCopy: contents.cover !== null,
					badges: [],
					extraClass: "audio-cover is-sheet",
				}),
				h.div
					.class("audio-titles")
					.children(
						h.h3
							.class("audio-chapter")
							.attr("dir", "auto")
							.children(hearing.title),
						h.p
							.class("audio-book")
							.attr("dir", "auto")
							.children(bookLine(hub, room))
					),
				h.div
					.class("audio-scrubber-block")
					.children(
						scrubberView(h, "sheet-range", "Chapter timeline", hearing),
						readoutView(h, room, hearing)
					),
				transportView(h, room, contents, timeline, hearing.chapter),
				utilitiesView(h, hub, room, true)
			)
		);
};

const popoverClassOf = (isCentered: boolean): string =>
	isCentered ? "popover from-bottom is-centered" : "popover from-bottom";

export const speedView = (h: H, room: Room, isCentered: boolean) =>
	h.div
		.key("speed")
		.id(panelId("speed"))
		.class(popoverClassOf(isCentered))
		.attrs({ role: "dialog", "aria-label": "Playback speed" })
		.children(
			h.div
				.class("popover-head")
				.children(
					h.h2.class("popover-title").children("Playback speed"),
					h.span
						.class("popover-value tabular")
						.children(`${room.rate.toFixed(2)}×`)
				),
			h.div.class("scrubber-wrap").children(
				h.label.class("sr-only").attr("for", "speed-range").children("Speed"),
				h.input
					.id("speed-range")
					.class("scrubber")
					.attrs({
						type: "range",
						min: String(SLOWEST),
						max: String(FASTEST),
						step: "0.05",
						"aria-valuetext": `${room.rate.toFixed(2)} times`,
					})
					.value(String(room.rate))
					.style({
						"--val": fillOf(room.rate - SLOWEST, FASTEST - SLOWEST),
					})
					.on("input", ({ value }) =>
						RoomMessage.SetSpeed({ rate: Number(value) })
					)
			),
			h.div.class("speed-presets").children(
				PRESETS.map((rate) =>
					h.button
						.class("chip")
						.attrs({
							type: "button",
							"aria-pressed": ariaBool(Math.abs(rate - room.rate) < 0.01),
						})
						.on("click", () => RoomMessage.SetSpeed({ rate }))
						.children(rateLabel(rate))
				)
			)
		);

const sleepChoiceView = (
	h: H,
	label: string,
	isPressed: boolean,
	message: RoomMessage
) =>
	h.button
		.class("menu-item")
		.attrs({ type: "button", "aria-pressed": ariaBool(isPressed) })
		.on("click", () => message)
		.children(label);

export const sleepView = (h: H, room: Room, isCentered: boolean) => {
	const isOff = !room.sleepEndOfChapter && Option.isNone(room.sleepMinutes);

	const left = Option.getOrUndefined(
		Option.map(room.sleepLeft, (minutes) =>
			h.span
				.class("popover-value tabular")
				.children(minutes === 1 ? "1 minute left" : `${minutes} minutes left`)
		)
	);

	return h.div
		.key("sleep")
		.id(panelId("sleep"))
		.class(popoverClassOf(isCentered))
		.attrs({ role: "dialog", "aria-label": "Sleep timer" })
		.children(
			h.div
				.class("popover-head")
				.children(h.h2.class("popover-title").children("Sleep timer"), left),
			h.div.class("sleep-list").children(
				sleepChoiceView(
					h,
					"Off",
					isOff,
					RoomMessage.SetSleepTimer({
						minutes: Option.none(),
						endOfChapter: false,
					})
				),
				SLEEP_CHOICES.map((minutes) =>
					sleepChoiceView(
						h,
						`${minutes} minutes`,
						Option.exists(room.sleepMinutes, (set) => set === minutes),
						RoomMessage.SetSleepTimer({
							minutes: Option.some(minutes),
							endOfChapter: false,
						})
					)
				),
				sleepChoiceView(
					h,
					"End of chapter",
					room.sleepEndOfChapter,
					RoomMessage.SetSleepTimer({
						minutes: Option.none(),
						endOfChapter: true,
					})
				)
			)
		);
};
