import { Catalogue } from "@prosody/server/Catalogue";
import { GrabTorrents } from "@prosody/server/GrabTorrents";
import { Context, Effect, Layer } from "effect";
import { Digest, SecureRandom } from "effect/crypto";
import { FetchHttpClient } from "effect/http";

import { Pending } from "./Pending.ts";
import { PersonalImports } from "./PersonalImports.ts";
import { ReadingCopies } from "./ReadingCopies.ts";
import { Stacks } from "./Stacks.ts";

const PressLive = Layer.mergeAll(
	Stacks.layer,
	ReadingCopies.layer,
	PersonalImports.layer,
	Pending.layer,
	GrabTorrents.layer,
	Catalogue.layer
).pipe(
	Layer.provide([
		Digest.layerWebCrypto,
		SecureRandom.layerWebCrypto,
		FetchHttpClient.layer,
	])
);

export const pressRuntime = Effect.gen(function* () {
	const services = yield* Layer.build(PressLive);

	return {
		stacks: Context.get(services, Stacks),
		copies: Context.get(services, ReadingCopies),
		personalImports: Context.get(services, PersonalImports),
		pending: Context.get(services, Pending),
		grabTorrents: Context.get(services, GrabTorrents),
		catalogue: Context.get(services, Catalogue),
	};
});
