import type { Html } from "@effect/ui/html";

import type { Listening, SiteMessage } from "./Model.ts";
import { roomView } from "./Room.ts";
import { AppRoute, docsHref } from "./Route.ts";

const docAt = (slug: string): string => AppRoute.Doc.href({ params: { slug } });

const INSTALLING = docAt("installing");

const ALIGNER = docAt("how-the-aligner-works");

const NEEDS = docAt("what-you-need");

const DOES: ReadonlyArray<readonly [string, string]> = [
	[
		"Text and audio in step",
		"When a book has both an EPUB and an M4B audiobook, Prosody aligns them sentence by sentence. The current sentence highlights as it plays, and tapping any sentence jumps the audio there.",
	],
	[
		"One place across devices",
		"Your place follows you between devices as a sentence, a timestamp or a page. Pause an audiobook on your phone, and your laptop opens the ebook at that same sentence.",
	],
	[
		"Built for a phone browser",
		"Install it to your home screen, control playback from the lock screen, open books offline and keep whole reading copies on the device when you need them.",
	],
	[
		"Works with single editions too",
		"Not every book needs a pair. EPUBs open to read, M4B audiobooks play by chapter, and PDFs open a page at a time.",
	],
];

const YOURS: ReadonlyArray<readonly [string, string]> = [
	[
		"Plain folders, untouched",
		"Point Prosody at folders organised by author and title. It never moves, renames or modifies your book files; reading copies live in a separate folder.",
	],
	[
		"Offline speech models",
		"Both speech models are baked into the container image and run on your CPU. Your books and audio never leave your machine.",
	],
	[
		"Accounts and single sign-on",
		"Share one library while keeping every reader’s places and nightstand separate. Sign in with OpenID Connect (such as Pocket ID) or built-in local accounts and invite links.",
	],
	[
		"One TypeScript codebase",
		"Licensed under MIT and structured so you, or a coding agent, can adapt its assumptions to your own hardware.",
	],
];

const FIGURES: ReadonlyArray<readonly [string, string]> = [
	["19×", "faster than real time across 72 hours of audio, on 8 CPU cores"],
	["~0.1 s", "median sentence start error across five measured books"],
	["Up to 40", "sentences checked by a second model before a sync is accepted"],
];

const NEEDED: ReadonlyArray<string> = [
	"A Linux host running Docker in swarm mode (benchmarked on 8 CPU cores, no GPU required).",
	"Caddy (or another reverse proxy) with a domain name and TLS certificate for the app.",
	"An optional OpenID Connect provider if you prefer single sign-on over built-in local accounts.",
	"DRM-free books (EPUB, M4B or PDF) in folders organised by author and title.",
];

const termsView = (
	h: Html.H<SiteMessage>,
	className: string,
	terms: ReadonlyArray<readonly [string, string]>
) =>
	h.dl
		.class(className)
		.children(terms.map(([term, means]) => h.div(h.dt(term), h.dd(means))));

export const homeView = (h: Html.H<SiteMessage>, listening: Listening) => [
	h.section
		.class("hero")
		.children(
			h.p.class("label").children("Self-hosted · open source · MIT"),
			h.h1("Read and listen to the same book, in sync."),
			h.p
				.class("lede")
				.children(
					"Prosody is a self-hosted app for DRM-free books you own. It aligns each audiobook to its ebook sentence by sentence on your own machine, and keeps one place per book across your devices."
				),
			h.p
				.class("calls")
				.children(
					h.a
						.attr("href", INSTALLING)
						.class("call")
						.children("Install Prosody"),
					h.a.attr("href", docsHref).children("Read the docs →")
				)
		),
	roomView(h, listening),
	h.section
		.class("band")
		.children(h.h2("What it does"), termsView(h, "pairs", DOES)),
	h.section
		.class("band")
		.children(
			h.h2("How alignment works"),
			h.p
				.class("lede")
				.children(
					"An offline speech model listens to the audiobook once and maps every sentence of the text onto the audio. A second model then checks a spread of aligned sentences against the page; if too few match, the alignment is rejected rather than shown."
				),
			termsView(h, "figures", FIGURES),
			h.p(h.a.attr("href", ALIGNER).children("Read how the aligner works →"))
		),
	h.section
		.class("band")
		.children(h.h2("Built to stay yours"), termsView(h, "pairs", YOURS)),
	h.section
		.class("band")
		.children(
			h.h2("What you need"),
			h.ul.class("needs").children(NEEDED.map((need) => h.li(need))),
			h.p
				.class("calls")
				.children(
					h.a
						.attr("href", INSTALLING)
						.class("call")
						.children("Install Prosody"),
					h.a.attr("href", NEEDS).children("Full requirements →")
				)
		),
];
