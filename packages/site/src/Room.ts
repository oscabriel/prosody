import type { Html } from "@effect/ui/html";

import { SiteMessage } from "./Model.ts";
import type { Listening } from "./Model.ts";
import { AUDIO, LENGTH, PASSAGE } from "./Passage.ts";
import { Listen, PLAYER } from "./Player.ts";

const clockOf = (seconds: number): string => {
	const whole = Math.max(0, Math.floor(seconds));

	return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
};

const stateOf = (index: number, sentence: number | null): string =>
	index === sentence ? "spoken" : "quiet";

const iconOf = (h: Html.H<SiteMessage>) =>
	h.svg.attrs({
		width: "18",
		height: "18",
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

export const roomView = (h: Html.H<SiteMessage>, listening: Listening) => {
	const progress = Math.min(1, Math.max(0, listening.time / LENGTH));
	const remaining = Math.max(0, LENGTH - listening.time);

	return h.figure.class("room").children(
		h.div
			.class("room-head")
			.children(
				h.p.class("room-book").children("Moby-Dick"),
				h.p.class("room-chapter").children("Chapter 1: Loomings")
			),
		h.p
			.class(
				"passage",
				listening.isPlaying && "is-playing",
				listening.sentence !== null && "has-active"
			)
			.children(
				PASSAGE.flatMap((spoken, index) => [
					h.span
						.class("sentence")
						.attr("data-state", stateOf(index, listening.sentence))
						.on("click", SiteMessage.ClickedSentence({ index }))
						.children(spoken.text),
					" ",
				])
			),
		h.div.class("room-dock").children(
			h.div
				.class("room-progress")
				.attr("aria-hidden", "true")
				.children(
					h.div
						.class("room-progress-fill")
						.style({ "--progress": String(progress) })
				),
			h.div.class("room-dock-row").children(
				h.button
					.attr("type", "button")
					.class("play")
					.attr("aria-label", listening.isPlaying ? "Pause" : "Listen")
					.on("click", SiteMessage.ClickedPlay())
					.children(listening.isPlaying ? pauseIcon(h) : playIcon(h)),
				h.div
					.class("room-dock-meta")
					.children(
						h.p.class("room-dock-title").children("Chapter 1: Loomings"),
						h.p
							.class("room-dock-clock")
							.children(
								`${clockOf(listening.time)} · ${clockOf(remaining)} left`
							)
					),
				h.p
					.class("hint")
					.children(
						"Tap any sentence to jump straight to that point in the audio."
					)
			)
		),
		h.audio
			.id(PLAYER)
			.attrs({ src: AUDIO, preload: "metadata" })
			.onMount(Listen()),
		h.figcaption(
			"Live output from Prosody’s aligner on public-domain sources: Project Gutenberg’s text of Moby-Dick and Stewart Wills’s LibriVox recording."
		)
	);
};
