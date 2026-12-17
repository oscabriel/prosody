import type { WorkId } from "@prosody/domain/Library/Work.id";
import { Schema } from "effect";
import { Html } from "effect/ui/html";

import { AccountPage } from "./Account.ts";
import { AuthPage } from "./Auth.ts";
import { AuthorPage } from "./Author.ts";
import { DeskPage } from "./Desk.ts";
import { appView, Hub } from "./Hub.ts";
import { AuthMode, AuthorTarget, HubProps } from "./HubContract.ts";
import { RoomPage } from "./Room.ts";
import { ShelfPage } from "./Shelf.ts";

export const authKeyOf = (mode: AuthMode): string =>
	AuthMode.match(mode, {
		Login: () => "auth-Login",
		Setup: () => "auth-Setup",
		Invite: ({ token }) => `auth-Invite-${token}`,
	});

export const authorKeyOf = (target: AuthorTarget): string =>
	AuthorTarget.match(target, {
		ById: ({ id }) => `author-id-${id}`,
		ByName: ({ name }) => `author-name-${name}`,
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
					author: (target) => [
						AuthorPage(h, { key: authorKeyOf(target), props: { target } }),
					],
					account: () => [AccountPage(h, { key: "account", props: {} })],
					room: (work) => [
						RoomPage(h, { key: roomKeyOf(work), props: { work } }),
					],
				}),
		}),
});
