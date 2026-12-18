import * as DomainCluster from "@alchemy.run/domain/EffectCluster";
import * as Cluster from "@alchemy.run/effect-cluster";
import * as ClusterDocker from "@alchemy.run/effect-cluster/Docker";
import { Prosody, ProsodyHandlers } from "@prosody/domain/Prosody.model";
import { Effect, Layer } from "effect";

import { GrabTorrents } from "./GrabTorrents.ts";
import { OpenLibraryMetadata } from "./OpenLibraryMetadata.ts";
import { PressAligner } from "./PressAligner.ts";
import { PressCopier } from "./PressCopier.ts";
import { PressImporter } from "./PressImporter.ts";
import { PressStacks } from "./PressStacks.ts";
import { ProwlarrIndexer, ProwlarrSettings } from "./ProwlarrIndexer.ts";
import { QBittorrentSettings } from "./QBittorrent.ts";
import { QBittorrentDownloads } from "./QBittorrentDownloads.ts";

export const Database = ClusterDocker.Database("Cluster");

export const Runners = ClusterDocker.SwarmPool("Runners", { replicas: 1 }).pipe(
	Layer.provide(Database),
	Layer.tap(() =>
		Effect.orDie(
			Effect.all([ProwlarrSettings, QBittorrentSettings], {
				concurrency: "unbounded",
			})
		)
	)
);

export default Prosody.layer(ProsodyHandlers).pipe(
	Layer.provide(
		Layer.mergeAll(
			ProwlarrIndexer,
			QBittorrentDownloads.pipe(Layer.provide(GrabTorrents.layer)),
			OpenLibraryMetadata,
			PressStacks,
			PressAligner,
			PressCopier,
			PressImporter
		)
	),
	Layer.provide(DomainCluster.layerEntities()),
	Layer.provide(
		Cluster.layerObjectHost("Prosody", {
			main: import.meta.url,
			pool: Runners,
		})
	)
);
