import { isPersonalWork } from "@prosody/domain/Import/Import.id";
import { WorkId } from "@prosody/domain/Library/Work.id";
import { Effect, Layer, Option, Schema } from "effect";
import { SecureRandom } from "effect/crypto";
import { FetchHttpClient } from "effect/http";
import { Query, Router } from "effect/ui";
import { BrowserHost, BrowserRouter } from "effect/ui/html";

import { AccountCommands, AccountQueries } from "./AccountQueries.ts";
import {
	applyAppearance,
	savedAppearance,
	savedLastRoom,
	savedRate,
	savedShelfLayout,
} from "./Appearance.ts";
import { AuthApi, savedReader } from "./AuthApi.ts";
import { AuthCommands, CheckInvite } from "./AuthCommands.ts";
import { CatalogueApi } from "./CatalogueApi.ts";
import { CatalogueQueries } from "./CatalogueQueries.ts";
import { CopyCommands, CopyFiles } from "./Copy.ts";
import { savedCopiesFor, unfinishedCopyFor } from "./DeviceCopies.ts";
import { isStandalone, mayClear } from "./DeviceStorage.ts";
import { HardNavigation, HardNavigationCommands } from "./HardNavigation.ts";
import { ImportApi, ImportCommands } from "./ImportApi.ts";
import { App } from "./Main.ts";
import { savedPlaces } from "./Places.ts";
import { syncWorkerReader } from "./PrivateDevice.ts";
import { DomainCommands, ReaderClient } from "./Prosody.ts";
import { goingBack } from "./RoomSubscriptions.ts";
import { AppRoute, roomHref } from "./Route.ts";
import { isShareWaiting, receiveShare } from "./Share.ts";

if (import.meta.env.PROD) {
	void navigator.serviceWorker.register("/worker.js");
}

const resumeLastRoom = Effect.gen(function* () {
	const isSharing = yield* isShareWaiting;
	const lastRoom = yield* savedLastRoom;
	const reader = yield* savedReader;

	const target = lastRoom.pipe(
		Option.filter(
			() => !isSharing && location.pathname === "/" && isStandalone()
		),
		Option.flatMap(Schema.decodeUnknownOption(WorkId)),
		Option.filter((work) => !isPersonalWork(work) || Option.isSome(reader))
	);

	if (Option.isSome(target)) {
		history.replaceState(history.state, "", roomHref(target.value));
	}
});

Effect.runSync(Effect.andThen(receiveShare, resumeLastRoom));

const flags = Effect.gen(function* () {
	const random = yield* SecureRandom.SecureRandom;
	const appearance = yield* savedAppearance;

	applyAppearance(appearance);

	const reader = yield* savedReader;
	const readerId = Option.map(reader, (user) => user.id);

	yield* syncWorkerReader(readerId);

	return {
		session: yield* random.uuidV4(),
		isOnline: navigator.onLine,
		reader,
		places: yield* savedPlaces(readerId),
		copies: yield* savedCopiesFor(readerId),
		unfinished: yield* unfinishedCopyFor(readerId),
		mayClearCopies: yield* mayClear,
		appearance,
		shelfLayout: yield* savedShelfLayout,
		systemDark: window.matchMedia("(prefers-color-scheme: dark)").matches,
		rate: yield* savedRate,
		canShare: "share" in navigator,
	};
}).pipe(Effect.provide(SecureRandom.layerWebCrypto));

const Services = Layer.mergeAll(
	ReaderClient.layer,
	AuthApi.layer,
	CatalogueApi.layer,
	ImportApi.layer,
	CopyFiles.layer,
	HardNavigation.layer
).pipe(Layer.provideMerge(FetchHttpClient.layer));

const Commands = Layer.mergeAll(
	DomainCommands,
	AuthCommands,
	CheckInvite.layer,
	AccountQueries,
	AccountCommands,
	CatalogueQueries,
	ImportCommands,
	CopyCommands,
	HardNavigationCommands
).pipe(Layer.provideMerge(Services));

const root = document.querySelector("#root");

if (root instanceof HTMLElement) {
	const Main = BrowserHost.mount(
		App,
		Effect.zipWith(Router.props(AppRoute), flags, ({ route }, saved) => ({
			route,
			flags: saved,
		})),
		root
	).pipe(
		Layer.provide([
			Commands,
			BrowserRouter.layer({
				routes: AppRoute,
				scroll: true,
				focus: false,
				announce: false,
			}),
			Query.layer({}),
		])
	);

	goingBack.pipe(
		Effect.andThen(Layer.launch(Main)),
		Effect.scoped,
		Effect.runFork
	);
}
