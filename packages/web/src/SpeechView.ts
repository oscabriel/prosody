import { Match, Option } from "effect";
import type { Html } from "effect/ui/html";

import type { HubShared } from "./HubContract.ts";
import { closeIcon, keptIcon } from "./Icons.ts";
import { ConfirmAction } from "./Model.ts";
import { percentOf } from "./OnDevice.ts";
import { awaitsPassage } from "./Passages.ts";
import { RoomMessage } from "./RoomContract.ts";
import type { Room } from "./RoomContract.ts";
import { SpeechKeeping, SpeechPhase } from "./SpeechModel.ts";
import { entryOf } from "./Steps.ts";
import {
	hasRecording,
	hasSpeechCue,
	isVoiceKept,
	mayHaveSpeech,
	offersSpeech,
	voiceIn,
} from "./Voice.ts";

type H = Html.H<RoomMessage>;

export interface Preparing {
	readonly label: string;
	readonly percent: Option.Option<number>;
	readonly canCancel: boolean;
}

const preparing = (
	percent: Option.Option<number>,
	canCancel: boolean
): Option.Option<Preparing> =>
	Option.some({
		label: Option.match(percent, {
			onNone: () => "Preparing narration…",
			onSome: (done) => `Preparing narration · ${done}%`,
		}),
		percent,
		canCancel,
	});

const measuredOf = (done: number, total: number): Option.Option<number> =>
	total > 0 && done > 0 ? Option.some(percentOf(done, total)) : Option.none();

export const preparingOf = (room: Room): Option.Option<Preparing> => {
	const { phase, wantsPlay } = room.speech;

	if (SpeechPhase.guards.Underway(phase)) {
		return preparing(measuredOf(phase.done, phase.total), true);
	}

	if (!offersSpeech(room)) {
		return Option.none();
	}

	const ifWanted = () =>
		wantsPlay ? preparing(Option.none(), false) : Option.none();

	return SpeechPhase.match(phase, {
		Asking: () => preparing(Option.none(), true),
		Making: ({ done, total }) => preparing(measuredOf(done, total), true),
		Underway: () => Option.none(),
		Fetching: ifWanted,
		Checking: ifWanted,
		Cancelling: ifWanted,
		Unchecked: () => Option.none(),
		Unreachable: () => Option.none(),
		Unavailable: () => Option.none(),
		Silent: () => Option.none(),
		Held: () => Option.none(),
		Voiced: () => Option.none(),
		Spare: () => Option.none(),
		Failed: () => Option.none(),
	});
};

export const underwayLabel = (room: Room): string | undefined => {
	const { phase } = room.speech;

	if (!SpeechPhase.guards.Underway(phase)) {
		return undefined;
	}

	if (awaitsPassage(room)) {
		return "Preparing this part…";
	}

	return phase.isFinished
		? "Narration ready"
		: Option.match(measuredOf(phase.done, phase.total), {
				onNone: () => "Preparing the rest…",
				onSome: (done) => `Preparing the rest · ${done}%`,
			});
};

const trackView = (h: H, percent: Option.Option<number>) => {
	const track = h.span
		.class("speech-track", Option.isNone(percent) && "is-unmeasured")
		.attrs({ role: "progressbar", "aria-label": "Preparing narration" });

	return Option.match(percent, {
		onNone: () => track.children(h.span.class("speech-track-fill")),
		onSome: (done) =>
			track
				.attrs({
					"aria-valuenow": String(done),
					"aria-valuemin": "0",
					"aria-valuemax": "100",
				})
				.children(
					h.span
						.class("speech-track-fill")
						.style({ "--progress": String(done / 100) })
				),
	});
};

const actionView = (h: H, label: string, message: RoomMessage) =>
	h.button
		.class("speech-action")
		.attr("type", "button")
		.on("click", () => message)
		.children(label);

const dismissView = (h: H) =>
	h.button
		.class("speech-dismiss")
		.attrs({ type: "button", "aria-label": "Dismiss" })
		.on("click", () => RoomMessage.DismissedSpeech())
		.children(closeIcon(h, 14));

const preparingView = (h: H, hub: HubShared, state: Preparing) =>
	h.div
		.key("speech-line")
		.class("speech-line")
		.children(
			h.span
				.class("speech-state")
				.children(
					h.span.class("speech-label tabular").children(state.label),
					trackView(h, state.percent)
				),
			state.canCancel &&
				h.button
					.class("speech-action")
					.attrs({ type: "button", "aria-label": "Cancel narration" })
					.disabled(!hub.isOnline)
					.on("click", () => RoomMessage.ClickedCancelSpeech())
					.children("Cancel")
		);

const failedView = (h: H, message: string) =>
	h.div
		.key("speech-line")
		.class("speech-line is-failed")
		.children(
			h.span.class("speech-message").children(message),
			actionView(h, "Try again", RoomMessage.ClickedRetrySpeech()),
			dismissView(h)
		);

const heldView = (h: H) =>
	h.div
		.key("speech-line")
		.class("speech-line")
		.children(
			h.span.class("speech-label").children("Narration ready"),
			actionView(h, "Listen", RoomMessage.ClickedHearSpeech())
		);

export const speechLineView = (h: H, hub: HubShared, room: Room) => {
	const { phase, wantsPlay } = room.speech;
	const state = Option.getOrUndefined(preparingOf(room));

	if (state !== undefined) {
		return preparingView(h, hub, state);
	}

	if (!offersSpeech(room)) {
		return false;
	}

	if (SpeechPhase.guards.Failed(phase)) {
		return failedView(h, phase.message);
	}

	return SpeechPhase.guards.Held(phase) && wantsPlay && heldView(h);
};

export const speechCueView = (h: H, room: Room) =>
	hasSpeechCue(room) &&
	h.div
		.key("pill-speech")
		.class("floating-pill sync-cue")
		.attrs({ role: "group", "aria-label": "Narration" })
		.children(
			h.span.children("Narration ready"),
			h.button
				.class("sync-cue-switch")
				.attrs({ type: "button", "aria-label": "Play the narration" })
				.on("click", () => RoomMessage.ClickedPlay())
				.children("Play"),
			h.button
				.class("sync-cue-dismiss")
				.attrs({ type: "button", "aria-label": "Dismiss" })
				.on("click", () => RoomMessage.DismissedSpeech())
				.children(closeIcon(h))
		);

const titleIn = (hub: HubShared, room: Room): string =>
	Option.match(entryOf(hub, room.work), {
		onNone: () => "this text",
		onSome: ({ title }) => title,
	});

const noteView = (h: H, text: string) => h.p.class("keep-note").children(text);

const voicedMenuView = (
	h: H,
	hub: HubShared,
	room: Room,
	isRemoving: boolean
) =>
	h.button
		.attr("type", "button")
		.class("btn btn-danger-ghost btn-sm")
		.disabled(isRemoving || !hub.isOnline)
		.on("click", () =>
			RoomMessage.RequestedConfirm({
				action: ConfirmAction.RemoveSpeech({
					work: room.work,
					title: titleIn(hub, room),
				}),
			})
		)
		.children(isRemoving ? "Removing…" : "Remove narration…");

const spareMenuView = (
	h: H,
	hub: HubShared,
	room: Room,
	{ isMaking, isRemoving }: { isMaking: boolean; isRemoving: boolean }
) =>
	isMaking
		? [
				noteView(
					h,
					"This book has an audiobook now. The narration you asked for is still being made."
				),
				h.button
					.attr("type", "button")
					.class("btn btn-secondary btn-sm")
					.disabled(isRemoving || !hub.isOnline)
					.on("click", () => RoomMessage.ClickedCancelSpeech())
					.children(isRemoving ? "Cancelling…" : "Cancel narration"),
			]
		: [
				noteView(
					h,
					"This book plays its audiobook. Your generated narration is still stored."
				),
				voicedMenuView(h, hub, room, isRemoving),
			];

const failedMenuView = (
	h: H,
	hub: HubShared,
	message: string,
	detail: string
) => [
	h.p.class("keep-note is-danger").children(message),
	detail !== "" &&
		h.details
			.class("tech-details")
			.children(
				h.summary.children("Technical details"),
				h.pre.children(detail)
			),
	h.button
		.attr("type", "button")
		.class("btn btn-secondary btn-sm")
		.disabled(!hub.isOnline)
		.on("click", () => RoomMessage.ClickedRetrySpeech())
		.children("Try again"),
];

const speechMenuBody = (h: H, hub: HubShared, room: Room) => {
	const { phase } = room.speech;
	const state = Option.getOrUndefined(preparingOf(room));

	if (state !== undefined) {
		return [preparingView(h, hub, state)];
	}

	if (SpeechPhase.guards.Spare(phase)) {
		return spareMenuView(h, hub, room, phase);
	}

	if (SpeechPhase.guards.Voiced(phase)) {
		return [voicedMenuView(h, hub, room, phase.isRemoving)];
	}

	return SpeechPhase.guards.Failed(phase)
		? failedMenuView(h, hub, phase.message, phase.detail)
		: [noteView(h, "Tap any sentence to hear this text read aloud.")];
};

export const speechMenuView = (h: H, hub: HubShared, room: Room) =>
	(hasRecording(room)
		? SpeechPhase.guards.Spare(room.speech.phase)
		: mayHaveSpeech(room) &&
			!SpeechPhase.guards.Unavailable(room.speech.phase)) &&
	h.div
		.key("menu-speech")
		.class("menu-section")
		.children(
			h.p.class("menu-label").children("Narration"),
			speechMenuBody(h, hub, room)
		);

export type VoiceKeep = "none" | "kept" | "keeping" | "missing";

export const voiceKeepOf = (room: Room): VoiceKeep => {
	if (Option.isNone(voiceIn(room))) {
		return "none";
	}

	if (isVoiceKept(room)) {
		return "kept";
	}

	return SpeechKeeping.guards.Keeping(room.speech.keeping)
		? "keeping"
		: "missing";
};

const missingView = (h: H, hub: HubShared, room: Room) => {
	const { keeping } = room.speech;

	return [
		SpeechKeeping.guards.Failed(keeping) &&
			h.p
				.class("keep-note is-danger")
				.attr("role", "alert")
				.children(`Could not keep the narration: ${keeping.reason}`),
		hub.isOnline
			? h.button
					.attr("type", "button")
					.class("btn btn-secondary btn-sm")
					.on("click", () => RoomMessage.ClickedKeepCopy())
					.children("Keep the narration too")
			: noteView(h, "The narration is not on this device"),
	];
};

export const voiceKeepView = (h: H, hub: HubShared, room: Room) =>
	Match.value(voiceKeepOf(room)).pipe(
		Match.when("none", () => []),
		Match.when("kept", () => [
			h.p
				.class("keep-note speech-kept")
				.children(keptIcon(h), h.span.children("Narration kept too")),
		]),
		Match.when("keeping", () => [
			h.div.class("keep-progress").children(
				h.div
					.class("keep-progress-row")
					.children(
						h.span.children(
							hub.isOnline
								? "Keeping the narration…"
								: "Waiting for a connection"
						)
					),
				h.button
					.attr("type", "button")
					.class("btn btn-ghost btn-sm keep-stop")
					.on("click", () => RoomMessage.ClickedStopKeepSpeech())
					.children("Stop")
			),
		]),
		Match.when("missing", () => missingView(h, hub, room)),
		Match.exhaustive
	);
