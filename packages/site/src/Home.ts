import type { Html } from "effect/ui/html";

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
		"When a book has both an EPUB and an M4B audiobook, Prosody aligns them sentence by sentence. The spoken sentence highlights as pages turn to follow, and selecting a sentence jumps the audio there.",
	],
	[
		"One place across devices",
		"Your place follows you between devices as a sentence, a timestamp or a page. Pause an audiobook on your phone, and your laptop opens the ebook at that same sentence.",
	],
	[
		"Built for a phone browser",
		"Install it to your home screen, control playback from the lock screen, open books offline and save full books on the device when you travel.",
	],
	[
		"Works with single editions too",
		"Not every book needs a pair. EPUBs open to read, M4B audiobooks play by chapter, and PDFs open a page at a time.",
	],
];

const YOURS: ReadonlyArray<readonly [string, string]> = [
	[
		"Plain folders, untouched",
		"Point Prosody at folders organised by author and title. It never moves, renames or modifies your files. Generated reading copies live in a separate folder.",
	],
	[
		"Offline speech models",
		"Both speech models are baked into the container image and run on your CPU. Your books and audio never leave your machine.",
	],
	[
		"Accounts and single sign-on",
		"Share one library while keeping every reader's places and currently reading list (nightstand) separate. Sign in with OpenID Connect (such as Pocket ID) or built-in local accounts and invite links.",
	],
	[
		"Open source and adaptable",
		"Licensed under MIT in one TypeScript repository. Every host path and address lives in one .env file, and the source is open if you want to change how it behaves.",
	],
];

const FIGURES: ReadonlyArray<readonly [string, string]> = [
	[
		"~30 min",
		"to align a 10-hour audiobook on an 8-core CPU (19× faster than real time across 72 hours measured)",
	],
	[
		"~0.1 s",
		"typical timing accuracy at the start of each sentence across five measured books",
	],
	[
		"Up to 40",
		"sentences verified by a second speech model before Prosody accepts a sync",
	],
];

const NEEDED: ReadonlyArray<string> = [
	"A Linux host running Docker in swarm mode (a single-node swarm on one machine is enough; benchmarked on 8 CPU cores, no GPU required).",
	"Caddy (or another reverse proxy) with a domain name and TLS certificate for the app.",
	"An optional OpenID Connect provider if you prefer single sign-on over built-in local accounts.",
	"Copy-protection-free (DRM-free) books in EPUB, M4B or PDF format, organised by author and title.",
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
			h.h1("Read and listen to the same book, in sync."),
			h.p
				.class("lede")
				.children(
					"Prosody is a self-hosted app for DRM-free books you own. It aligns each audiobook to its ebook sentence by sentence on your own machine, and keeps one reading place per book across your devices."
				),
			h.p
				.class("calls")
				.children(
					h.a
						.attr("href", INSTALLING)
						.class("call")
						.children("Install Prosody"),
					h.a
						.attr("href", docsHref)
						.class("link-inline")
						.children("Read the docs →")
				)
		),
	roomView(h, listening),
	h.section
		.class("band")
		.children(h.h2("What it does"), termsView(h, "pairs", DOES)),
	h.section.class("band").children(
		h.h2("Inside the app"),
		h.p
			.class("lede")
			.children(
				"One shelf for your ebooks, audiobooks and PDFs on desktop, and a full-screen reading room with a docked player on your phone."
			),
		h.div.class("showcase").children(
			h.figure.class("shot shot-desktop").children(
				h.img.attrs({
					src: "/preview/shelf-desktop.png",
					alt: "Prosody desktop shelf showing currently reading books on the nightstand with progress bars and a cover grid of public-domain books",
					width: "1200",
					height: "770",
					loading: "lazy",
				}),
				h.figcaption(
					"The shelf on desktop: currently reading books on the nightstand above a searchable, filterable library."
				)
			),
			h.figure.class("shot shot-phone").children(
				h.img.attrs({
					src: "/preview/room-phone.png",
					alt: "Prosody reading room on a phone displaying paginated Moby-Dick text with the spoken sentence highlighted and a compact audio player dock below",
					width: "390",
					height: "780",
					loading: "lazy",
				}),
				h.figcaption(
					"The reading room on a phone: paginated prose, live sentence highlight and chapter controls."
				)
			)
		)
	),
	h.section
		.class("band")
		.children(
			h.h2("How alignment works"),
			h.p
				.class("lede")
				.children(
					"An offline speech model listens to the audiobook once and maps every sentence of the text onto the audio. A second model then checks a spread of aligned sentences against the page. If too few match, Prosody rejects the alignment rather than showing a drifted highlight."
				),
			termsView(h, "figures", FIGURES),
			h.p(
				h.a
					.attr("href", ALIGNER)
					.class("link-inline")
					.children("Read how the aligner works →")
			)
		),
	h.section
		.class("band")
		.children(h.h2("Built to stay yours"), termsView(h, "pairs", YOURS)),
	h.section
		.class("band")
		.children(
			h.h2("What you need"),
			h.p
				.class("lede")
				.children(
					"There is no hosted service or App Store download. You run Prosody on your own Linux machine."
				),
			h.ul.class("needs").children(NEEDED.map((need) => h.li(need))),
			h.p
				.class("calls")
				.children(
					h.a
						.attr("href", INSTALLING)
						.class("call")
						.children("Install Prosody"),
					h.a
						.attr("href", NEEDS)
						.class("link-inline")
						.children("Full requirements →")
				)
		),
];
