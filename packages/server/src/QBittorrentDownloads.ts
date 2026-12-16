import {
	Downloads,
	DownloadsFailed,
} from "@prosody/domain/Acquisition/Downloads.external";
import type { GrabId } from "@prosody/domain/Acquisition/Grab.id";
import { Array, Effect, Layer, Option } from "effect";
import { FetchHttpClient, HttpClient } from "effect/http";

import { GrabTorrents } from "./GrabTorrents.ts";
import { torrentOf } from "./ProwlarrIndexer.ts";
import type { Torrent } from "./QBittorrent.ts";
import { signIn } from "./QBittorrent.ts";
import { infoHashOf } from "./TorrentInfoHash.ts";

type QBittorrent = Effect.Success<ReturnType<typeof signIn>>;

const failed = ({ reason }: { readonly reason: string }) =>
	new DownloadsFailed({ reason });

const resume = Effect.fnUntraced(function* (
	qbittorrent: QBittorrent,
	torrent: Torrent
) {
	const hashes = { hashes: torrent.hash };

	yield* qbittorrent.send("/api/v2/torrents/start", hashes);
	yield* qbittorrent.send("/api/v2/torrents/reannounce", hashes);
});

const torrentsAt = (qbittorrent: QBittorrent, hash: Option.Option<string>) =>
	Option.match(hash, {
		onNone: () => Effect.succeed<ReadonlyArray<Torrent>>([]),
		onSome: (hashes) =>
			qbittorrent.torrents({ category: qbittorrent.category, hashes }),
	});

const purgeTag = (qbittorrent: QBittorrent, grab: GrabId) =>
	qbittorrent.deleteTags(grab).pipe(
		Effect.catchTag("QBittorrentFailed", (cause) =>
			Effect.logWarning("a released grab's tag stayed behind", {
				grab,
				cause,
			})
		)
	);

export const QBittorrentDownloads = Downloads.toLayer(
	Effect.gen(function* () {
		const grabTorrents = yield* GrabTorrents;

		const withClient = Effect.provideService(
			HttpClient.HttpClient,
			yield* HttpClient.HttpClient
		);

		return {
			download: Effect.fn("QBittorrent.download")(
				function* ({ grab, release }) {
					const qbittorrent = yield* signIn();
					const stored = yield* grabTorrents.hashOf(grab);
					const [known] = yield* torrentsAt(qbittorrent, stored);

					if (known !== undefined) {
						return yield* resume(qbittorrent, known);
					}

					const [tagged] = yield* qbittorrent.torrents({ tag: grab });

					if (tagged !== undefined) {
						yield* grabTorrents.remember(grab, tagged.hash);

						return yield* resume(qbittorrent, tagged);
					}

					if (release.link === null) {
						return yield* new DownloadsFailed({
							reason: "This offer is older than grabbing: search again",
						});
					}

					const bytes = yield* torrentOf(release.link);
					const { hash, alternate } = yield* infoHashOf(bytes);

					const [present] = yield* qbittorrent.torrents({
						category: qbittorrent.category,
						hashes: [hash, ...Option.toArray(alternate)].join("|"),
					});

					if (present !== undefined) {
						yield* grabTorrents.remember(grab, present.hash);

						return yield* resume(qbittorrent, present);
					}

					yield* grabTorrents.remember(grab, hash);

					return yield* qbittorrent.add(bytes, grab);
				},
				Effect.mapError(failed),
				withClient
			),
			remove: Effect.fn("QBittorrent.remove")(
				function* ({ grab }) {
					const qbittorrent = yield* signIn();
					const stored = yield* grabTorrents.hashOf(grab);
					const known = yield* torrentsAt(qbittorrent, stored);
					const tagged = yield* qbittorrent.torrents({ tag: grab });

					const torrents = Array.dedupeWith(
						[...known, ...tagged],
						(left, right) =>
							left.hash.toLowerCase() === right.hash.toLowerCase()
					);

					for (const torrent of torrents) {
						yield* qbittorrent.send("/api/v2/torrents/delete", {
							hashes: torrent.hash,
							deleteFiles: "false",
						});
					}

					if (Option.isNone(stored) || tagged.length > 0) {
						yield* purgeTag(qbittorrent, grab);
					}

					yield* grabTorrents.forget(grab);
				},
				Effect.mapError(failed),
				withClient
			),
		};
	})
).pipe(Layer.provide(FetchHttpClient.layer));
