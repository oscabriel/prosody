import { describe, it } from "@effect/vitest";
import { Effect } from "effect";
import { Component } from "effect/ui";
import { HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";

import { SiteMessage } from "../src/Model.ts";
import { PASSAGE } from "../src/Passage.ts";
import {
	Listen,
	Pause,
	Play,
	PlayFrom,
	RoomKeys,
	Scrub,
	Seek,
} from "../src/Player.ts";
import { AppRoute } from "../src/Route.ts";
import { siteOf } from "../src/Site.ts";
import { ON_DISK } from "./OnDisk.ts";

const Site = siteOf(ON_DISK);

const sentence = (index: number) =>
	Locator.text(PASSAGE[index]?.text ?? "", { exact: true });

const clock = Locator.className("room-dock-clock");

const status = Locator.className("room-dock-title");

const ROUTER = "effect/ui/Router";

describe("the reading room on the front page", () => {
	it.effect("plays from a sentence when it is pressed", () =>
		Effect.gen(function* () {
			const s = yield* HtmlScene.make(Site, { route: AppRoute.Home() });

			s.expectMount(RoomKeys())
				.expectMount(Scrub())
				.expectMount(Listen())
				.expect(sentence(0))
				.toHaveAttribute("data-state", "spoken")
				.click(sentence(1))
				.expectExact(PlayFrom.make({ time: 2.23 }))
				.resolve(PlayFrom, Component.noop)
				.expect(sentence(1))
				.toHaveAttribute("data-state", "spoken")
				.expect(sentence(0))
				.toHaveAttribute("data-state", "quiet");
		})
	);

	it.effect("follows the audio as it plays and scrubs on seek", () =>
		Effect.gen(function* () {
			const s = yield* HtmlScene.make(Site, { route: AppRoute.Home() });

			s.expectMount(RoomKeys())
				.expectMount(Scrub())
				.expectMount(Listen())
				.mounted(Listen, SiteMessage.Played())
				.expect(Locator.className("passage"))
				.toHaveAttribute("class", "passage is-playing has-active")
				.mounted(Listen, SiteMessage.Ticked({ time: 2.3 }))
				.expect(sentence(1))
				.toHaveAttribute("data-state", "spoken")
				.expect(clock)
				.toHaveText("0:02 · 1:15 left")
				.mounted(Scrub, SiteMessage.Scrubbed({ time: 56 }))
				.expectExact(Seek.make({ time: 56 }))
				.resolve(Seek, Component.noop)
				.expect(sentence(4))
				.toHaveAttribute("data-state", "spoken")
				.click(Locator.className("play"))
				.expectExact(Pause)
				.resolve(Pause, Component.noop)
				.mounted(Listen, SiteMessage.Paused())
				.click(Locator.className("play"))
				.expectExact(Play)
				.resolve(Play, Component.noop);
		})
	);

	it.effect("surfaces an audio failure and lets the reader retry", () =>
		Effect.gen(function* () {
			const s = yield* HtmlScene.make(Site, { route: AppRoute.Home() });

			s.expectMount(RoomKeys())
				.expectMount(Scrub())
				.expectMount(Listen())
				.mounted(Listen, SiteMessage.Failed())
				.expect(status)
				.toHaveText(
					"Audio could not load. Check your connection and try again."
				)
				.click(Locator.className("play"))
				.expectExact(Play)
				.resolve(Play, Component.noop);
		})
	);

	it.effect("starts quiet again after another page", () =>
		Effect.gen(function* () {
			const s = yield* HtmlScene.make(Site, { route: AppRoute.Home() });

			s.expectMount(RoomKeys())
				.expectMount(Scrub())
				.expectMount(Listen())
				.mounted(Listen, SiteMessage.Ticked({ time: 60 }))
				.expect(sentence(5))
				.toHaveAttribute("data-state", "spoken")
				.subscription(
					ROUTER,
					SiteMessage.ChangedRoute({ route: AppRoute.Blog() })
				)
				.expect(Locator.tag("audio"))
				.toBeAbsent()
				.subscription(
					ROUTER,
					SiteMessage.ChangedRoute({ route: AppRoute.Home() })
				)
				.expectMount(RoomKeys())
				.expectMount(Scrub())
				.expectMount(Listen())
				.expect(sentence(5))
				.toHaveAttribute("data-state", "quiet")
				.expect(sentence(0))
				.toHaveAttribute("data-state", "spoken")
				.expect(clock)
				.toHaveText("0:00 · 1:17 left");
		})
	);
});
