import { Html } from "@effect/ui/html";
import type { WorkId } from "@prosody/domain/Library/Work.id";
import { Schema } from "effect";

import { AccountPage } from "./Account.ts";
import { AuthPage } from "./Auth.ts";
import { DeskPage } from "./Desk.ts";
import { appView, Hub } from "./Hub.ts";
import { AuthMode, HubProps } from "./HubContract.ts";
import { RoomPage } from "./Room.ts";
import { ShelfPage } from "./Shelf.ts";

export const authKeyOf = (mode: AuthMode): string =>
	AuthMode.match(mode, {
		Login: () => "auth-Login",
		Setup: () => "auth-Setup",
		Invite: ({ token }) => `auth-Invite-${token}`,
	});

export const roomKeyOf = (work: WorkId): string => `room-${work}`;

export const App = Html.component({
	name: "Prosody",
	props: HubProps,
	model: Schema.Null,
	message: Schema.Never,
	restore: false,
}).make({
	init: () => null,
	update: ($) => $.model,
	view: (h) =>
		Hub(h, {
			key: "hub",
			props: h.props,
			view: (hub) =>
				appView(h, hub, {
					auth: (mode) => [
						AuthPage(h, { key: authKeyOf(mode), props: { mode } }),
					],
					shelf: () => [ShelfPage(h, { key: "shelf", props: {} })],
					desk: () => [DeskPage(h, { key: "desk", props: {} })],
					account: () => [AccountPage(h, { key: "account", props: {} })],
					room: (work) => [
						RoomPage(h, { key: roomKeyOf(work), props: { work } }),
					],
				}),
		}),
});
