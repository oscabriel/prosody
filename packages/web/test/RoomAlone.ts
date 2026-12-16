import { WorkId } from "@prosody/domain/Library/Work.id";
import { Schema } from "effect";
import { Html } from "effect/ui/html";

import {
	HUB_RECEIVES,
	HubKey,
	HubRequest,
	HubShared,
	RoomReport,
} from "../src/HubContract.ts";
import { RoomPage } from "../src/Room.ts";

const HubAloneProps = Schema.Struct({ hub: HubShared });

const HubAlone = Html.component({
	name: "Hub",
	props: HubAloneProps,
	model: Schema.Null,
	message: HubRequest,
	restore: false,
	shares: {
		key: HubKey,
		value: ({ props }) => props.hub,
		schema: HubShared,
		receives: HUB_RECEIVES,
		collects: { schema: RoomReport },
	},
}).make({
	init: () => null,
	update: ($) => $.model,
});

const RoomAloneProps = Schema.Struct({ hub: HubShared, work: WorkId });

export const RoomAlone = Html.component({
	name: "Prosody",
	props: RoomAloneProps,
	model: Schema.Null,
	message: Schema.Never,
	restore: false,
}).make({
	init: () => null,
	update: ($) => $.model,
	view: (h) =>
		HubAlone(h, {
			key: "hub",
			props: { hub: h.props.hub },
			view: () =>
				RoomPage(h, {
					key: `room-${h.props.work}`,
					props: { work: h.props.work },
				}),
		}),
});
