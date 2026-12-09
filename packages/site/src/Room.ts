import type { Html } from "effect/ui/html";

import { SiteMessage } from "./Model.ts";
import type { Listening } from "./Model.ts";
import { AUDIO, LENGTH, PASSAGE } from "./Passage.ts";
import { Listen, PLAYER, PROGRESS_FILL, RoomKeys, Scrub } from "./Player.ts";

const clockOf = (seconds: number): string => {
	const whole = Math.max(0, Math.floor(seconds));

	return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
};

const stateOf = (index: number, sentence: number | null): string =>
	index === sentence ? "spoken" : "quiet";

const iconOf = (h: Html.H<SiteMessage>) =>
	h.svg.attrs({
		width: "16",
		height: "16",
		viewBox: "0 0 24 24",
		fill: "currentColor",
		"aria-hidden": "true",
	});

const playIcon = (h: Html.H<SiteMessage>) =>
	iconOf(h).children(
		h.path.attr(
			"d",
			"M7 5.2v13.6c0 .8.85 1.3 1.54.9l10.8-6.8a1.05 1.05 0 0 0 0-1.8L8.54 4.3A1.05 1.05 0 0 0 7 5.2Z"
		)
	);

const pauseIcon = (h: Html.H<SiteMessage>) =>
	iconOf(h).children(
		h.rect.attrs({ x: "6", y: "4.5", width: "4.2", height: "15", rx: "1.2" }),
		h.rect.attrs({
			x: "13.8",
			y: "4.5",
			width: "4.2",
			height: "15",
			rx: "1.2",
		})
	);

const spinnerIcon = (h: Html.H<SiteMessage>) =>
	h.svg
		.class("play-spinner")
		.attrs({
			width: "16",
			height: "16",
			viewBox: "0 0 24 24",
			fill: "none",
			stroke: "currentColor",
			"stroke-width": "2.4",
			"stroke-linecap": "round",
			"aria-hidden": "true",
		})
		.children(h.path.attr("d", "M12 3a9 9 0 0 1 9 9"));

const BUTTON_LABELS: Record<Listening["status"], string> = {
	playing: "Pause",
	loading: "Loading",
	ended: "Replay",
	error: "Try again",
	idle: "Listen",
	paused: "Listen",
};

const buttonLabelOf = (listening: Listening): string =>
	BUTTON_LABELS[listening.status];

const statusLineOf = (listening: Listening): string => {
	const current = (listening.sentence ?? 0) + 1;
	const count = PASSAGE.length;

	const lines: Record<Listening["status"], string> = {
		playing: `Playing · Sentence ${current} of ${count}`,
		loading: "Loading audio…",
		ended: "Passage finished",
		error: "Audio could not load. Check your connection and try again.",
		paused: `Paused · Sentence ${current} of ${count}`,
		idle: `Sentence ${current} of ${count} · Ready to listen`,
	};

	return lines[listening.status];
};

const controlIconOf = (h: Html.H<SiteMessage>, listening: Listening) => {
	if (listening.status === "playing") {
		return pauseIcon(h);
	}

	if (listening.status === "loading") {
		return spinnerIcon(h);
	}

	return playIcon(h);
};

export const roomView = (h: Html.H<SiteMessage>, listening: Listening) => {
	const isPlaying = listening.status === "playing";
	const isLoading = listening.status === "loading";
	const progress = Math.min(1, Math.max(0, listening.time / LENGTH));
	const remaining = Math.max(0, LENGTH - listening.time);
	const buttonLabel = buttonLabelOf(listening);

	return h.figure
		.class("room")
		.onMount(RoomKeys())
		.children(
			h.div
				.class("room-head")
				.children(
					h.p.class("room-book").children("Moby-Dick"),
					h.p.class("room-chapter").children("Chapter 1: Loomings")
				),
			h.p
				.class(
					"passage",
					isPlaying && "is-playing",
					listening.sentence !== null && "has-active"
				)
				.children(
					PASSAGE.flatMap((spoken, index) => {
						const state = stateOf(index, listening.sentence);

						return [
							h.span
								.class("sentence")
								.attrs(
									state === "spoken"
										? {
												role: "button",
												tabindex: "0",
												"data-state": state,
												"data-index": String(index),
												"aria-current": "true",
											}
										: {
												role: "button",
												tabindex: "0",
												"data-state": state,
												"data-index": String(index),
											}
								)
								.on("click", SiteMessage.ClickedSentence({ index }))
								.children(spoken.text),
							" ",
						];
					})
				),
			h.div.class("room-dock").children(
				h.div.class("room-scrubber-wrap").children(
					h.div
						.class("room-progress")
						.attr("aria-hidden", "true")
						.children(
							h.div
								.id(PROGRESS_FILL)
								.class("room-progress-fill")
								.style({ transform: `scaleX(${String(progress)})` })
						),
					h.input
						.class("room-scrubber")
						.attrs({
							type: "range",
							min: "0",
							max: String(LENGTH),
							step: "0.1",
							"aria-label": "Seek Moby-Dick audio",
							"aria-valuetext": `${clockOf(listening.time)} of ${clockOf(LENGTH)}`,
						})
						.value(String(listening.time))
						.onMount(Scrub())
				),
				h.div.class("room-dock-row").children(
					h.button
						.attrs(
							isLoading
								? { type: "button", "aria-busy": "true" }
								: { type: "button" }
						)
						.class("play")
						.on("click", SiteMessage.ClickedPlay())
						.children(controlIconOf(h, listening), h.span(buttonLabel)),
					h.div.class("room-dock-meta").children(
						h.p
							.class(
								"room-dock-title",
								listening.status === "error" && "is-error"
							)
							.attr("aria-live", "polite")
							.children(statusLineOf(listening)),
						h.p
							.class("room-dock-clock")
							.children(
								`${clockOf(listening.time)} · ${clockOf(remaining)} left`
							)
					),
					h.p
						.class("hint")
						.children(
							"Select any sentence to jump there, or use left and right arrow keys."
						)
				)
			),
			h.audio
				.id(PLAYER)
				.attrs({ src: AUDIO, preload: "none", controls: "controls" })
				.onMount(Listen()),
			h.figcaption(
				"Live output from Prosody's aligner on public-domain sources: Project Gutenberg's text of Moby-Dick and Stewart Wills's LibriVox recording."
			)
		);
};
