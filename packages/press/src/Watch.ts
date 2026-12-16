import type { GrabId } from "@prosody/domain/Acquisition/Grab.id";
import type { PressApi } from "@prosody/domain/PressApi.api";
import type { GrabTorrents } from "@prosody/server/GrabTorrents";
import {
	grabOf,
	isSetUp,
	progressOf,
	signIn,
} from "@prosody/server/QBittorrent";
import type { Torrent } from "@prosody/server/QBittorrent";
import { DateTime, Effect, Option } from "effect";

type Model = Pick<
	Effect.Success<ReturnType<typeof PressApi.clientHttp>>,
	"RecordPayloadArrived" | "RecordProgress" | "RecordSeeding" | "RecordStall"
>;

const rememberGrabs = Effect.fn("Press.rememberGrabs")(function* (
	grabTorrents: GrabTorrents["Service"],
	grabs: ReadonlyArray<GrabId>,
	hash: string
) {
	for (const grab of grabs) {
		yield* grabTorrents.remember(grab, hash).pipe(
			Effect.catchTag("GrabTorrentsError", (cause) =>
				Effect.logWarning("a torrent's hash was not remembered", {
					grab,
					cause,
				})
			)
		);
	}
});

const rememberedGrabsOf = Effect.fn("Press.rememberedGrabsOf")(function* (
	grabTorrents: GrabTorrents["Service"],
	torrent: Torrent,
	byHash: ReadonlyMap<string, ReadonlyArray<GrabId>>
) {
	const known = byHash.get(torrent.hash.toLowerCase());

	if (known !== undefined && known.length > 0) {
		return known;
	}

	const byV1 = byHash.get(torrent.infohash_v1?.toLowerCase() ?? "");

	const found =
		byV1 !== undefined && byV1.length > 0
			? byV1
			: Option.toArray(grabOf(torrent));

	if (found.length > 0) {
		yield* rememberGrabs(grabTorrents, found, torrent.hash);
	}

	return found;
});

export const watchDownloads = Effect.fn("Press.watch")(function* (
	press: Model,
	grabTorrents: GrabTorrents["Service"]
) {
	if (!(yield* isSetUp)) {
		return;
	}

	const qbittorrent = yield* signIn();
	const now = DateTime.toEpochMillis(yield* DateTime.now) / 1000;

	const { category } = qbittorrent;
	const byHash = yield* grabTorrents.all;

	for (const torrent of yield* qbittorrent.torrents({ category })) {
		const grabs = yield* rememberedGrabsOf(grabTorrents, torrent, byHash);
		const { percent, stall, payload, hours } = progressOf(torrent, now);

		for (const grab of grabs) {
			if (Option.isSome(payload)) {
				yield* press.RecordPayloadArrived({
					grab,
					payload: payload.value,
				});
				yield* press.RecordSeeding({ grab, hours });
			} else {
				yield* press.RecordProgress({ grab, percent });

				if (Option.isSome(stall)) {
					yield* press.RecordStall({ grab, reason: stall.value });
				}
			}
		}
	}
});
