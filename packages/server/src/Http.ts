import * as DomainHttp from "@alchemy.run/domain/Http";
import { ReaderApi } from "@prosody/domain/ReaderApi.api";
import * as Http from "alchemy/Http";
import { Layer } from "effect";
import { HttpRouter } from "effect/http";
import { HttpApiBuilder } from "effect/http-api";

export const ReaderHttp = DomainHttp.toHttpApi(ReaderApi, {
	expose: [
		"Wanted.get",
		"Wanted.watch",
		"Shelf.get",
		"Shelf.watch",
		"Place.get",
		"Place.watch",
		"Nightstand.get",
		"Nightstand.watch",
		"Imports.get",
		"Imports.watch",
		"WantBook",
		"WithdrawWant",
		"SearchAgain",
		"CorrectTitle",
		"GrabRelease",
		"ResumeGrab",
		"AbandonGrab",
		"ReleasePayload",
		"WatchAuthor",
		"UnwatchAuthor",
		"DismissAuthorRelease",
		"RealignNarration",
		"RemakeCopy",
		"KeepPlace",
		"OpenBook",
		"FinishBook",
		"SetAside",
		"SaveImport",
		"RemoveImport",
	],
});

export const plainFetch = HttpRouter.toHttpEffect(
	HttpApiBuilder.layer(ReaderHttp.api, { openapiPath: "/openapi.json" }).pipe(
		Layer.provide(ReaderHttp.layer),
		Layer.provide(Http.Platform)
	)
);
