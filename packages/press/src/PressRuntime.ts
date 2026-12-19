import { Audio } from "@prosody/aligner/Audio";
import { Catalogue } from "@prosody/server/Catalogue";
import { GrabTorrents } from "@prosody/server/GrabTorrents";
import { Context, Effect, Layer } from "effect";
import { Digest, SecureRandom } from "effect/crypto";
import { FetchHttpClient } from "effect/http";

import { CpuTurns } from "./CpuTurns.ts";
import { GeneratedSpeech } from "./GeneratedSpeech.ts";
import { Pending } from "./Pending.ts";
import { PersonalImports } from "./PersonalImports.ts";
import { ReadingCopies } from "./ReadingCopies.ts";
import { SpeechEngine } from "./SpeechEngine.ts";
import { SpeechText } from "./SpeechText.ts";
import { Stacks } from "./Stacks.ts";

const SpeechLive = GeneratedSpeech.layer.pipe(
	Layer.provide([SpeechText.layer, SpeechEngine.layer, Audio.layer]),
	Layer.provideMerge(CpuTurns.layer)
);

const PressLive = Layer.mergeAll(
	Stacks.layer,
	ReadingCopies.layer,
	PersonalImports.layer,
	SpeechLive,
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
		speech: Context.get(services, GeneratedSpeech),
		cpuTurns: Context.get(services, CpuTurns),
		pending: Context.get(services, Pending),
		grabTorrents: Context.get(services, GrabTorrents),
		catalogue: Context.get(services, Catalogue),
	};
});
