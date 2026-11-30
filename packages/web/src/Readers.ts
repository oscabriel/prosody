import type { ReaderId } from "@prosody/domain/Reader.id";
import { Option } from "effect";

import { AuthState } from "./Model.ts";
import type { AuthUser } from "./Model.ts";

export const NO_READER_ID = "u-none";

export interface Signed {
	readonly auth: AuthState;
}

export interface PlacesOwned extends Signed {
	readonly placesReader: Option.Option<ReaderId>;
}

export const userOf = (model: Signed): Option.Option<AuthUser> =>
	AuthState.guards.SignedIn(model.auth)
		? Option.some(model.auth.user)
		: Option.none();

export const readerIn = (model: Signed): Option.Option<ReaderId> =>
	Option.map(userOf(model), (user) => user.id);

export const isSignedIn = (model: Signed): boolean =>
	AuthState.guards.SignedIn(model.auth);

export const isAdmin = (model: Signed): boolean =>
	Option.exists(userOf(model), (user) => user.role === "admin");

export const placesReaderIn = (model: PlacesOwned): Option.Option<ReaderId> =>
	Option.filter(readerIn(model), (reader) =>
		Option.exists(model.placesReader, (owner) => owner === reader)
	);
