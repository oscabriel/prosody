import { AuthorId } from "@prosody/domain/Library/Author.id";
import { WorkId } from "@prosody/domain/Library/Work.id";
import { Schema } from "effect";
import { Route, Router } from "effect/ui";

import type { LoginQuery } from "./Model.ts";

export const AppRoute = Route.union({
	Room: Route.make("/read/:work", { params: { work: WorkId } }),
	Author: Route.make("/desk/author/:author", { params: { author: AuthorId } }),
	AuthorLookup: Route.make("/desk/author", { search: { name: Schema.String } }),
	Desk: Route.make("/desk"),
	Login: Route.make("/login", {
		search: {
			redirect: Schema.optional(Schema.String),
			error: Schema.optional(Schema.String),
		},
	}),
	Setup: Route.make("/setup"),
	Invite: Route.make("/invite/:token", { params: { token: Schema.String } }),
	Account: Route.make("/account"),
	Shelf: Route.make("/"),
	NotFound: Route.make("/*"),
});

export type AppRoute = typeof AppRoute.Type;

export type LoginRoute = typeof AppRoute.cases.Login.Type;

export const Nav = Router.navigable(AppRoute);

export const pathOf = (route: AppRoute): string => AppRoute.printPath(route);

export const addressOf = (route: AppRoute): string => AppRoute.print(route);

export const shelfPath: string = AppRoute.Shelf.href();

export const deskPath: string = AppRoute.Desk.href();

export const accountPath: string = AppRoute.Account.href();

export const loginPath: string = AppRoute.printPath(AppRoute.Login());

export const roomHref = (work: WorkId): string =>
	AppRoute.Room.href({ params: { work } });

export const authorHref = (author: AuthorId): string =>
	AppRoute.Author.href({ params: { author } });

export const authorLookupHref = (name: string): string =>
	AppRoute.AuthorLookup.href({ search: { name } });

export const isSafePath = (path: string): boolean =>
	path.startsWith("/") &&
	!path.startsWith("//") &&
	!path.includes("\\") &&
	/^[ -~]*$/u.test(path);

export const loginPathFor = (redirect: string): string =>
	redirect === "/"
		? loginPath
		: `${loginPath}?${new URLSearchParams({ redirect }).toString()}`;

export const loginQueryOf = (route: LoginRoute): LoginQuery => {
	const redirect = route.search.redirect ?? "/";

	return {
		redirect: isSafePath(redirect) ? redirect : "/",
		ssoFailed: route.search.error === "sso",
	};
};

export const isAuthPath = (href: string): boolean => href.startsWith("/auth/");
