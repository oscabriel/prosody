import type { Command, Component, Router } from "effect/ui";
import { HtmlSubscription } from "effect/ui/html";

import type {
	FetchMe,
	LeaveSignedOut,
	ReloadAs,
	SignOut,
	TryAgain,
} from "./AuthCommands.ts";
import { TryAgain as TryAgainCommand } from "./AuthCommands.ts";
import { HubMessage } from "./HubContract.ts";
import type { HubModel } from "./HubContract.ts";
import type { FetchImportMeta } from "./ImportApi.ts";
import type {
	FinishBook,
	KeepPlace,
	OpenBook,
	RealignNarration,
	RemakeCopy,
	RemoveImport,
	SetAside,
} from "./Prosody.ts";

export type HubServices =
	| FetchMe
	| TryAgain
	| SignOut
	| LeaveSignedOut
	| ReloadAs
	| KeepPlace
	| OpenBook
	| FinishBook
	| SetAside
	| RealignNarration
	| RemakeCopy
	| RemoveImport
	| FetchImportMeta
	| Router.Replace;

export type HubCommand = Command.Command<
	HubMessage | Component.Noop,
	HubServices
>;

export interface HubNext {
	readonly model: HubModel;
	readonly commands: ReadonlyArray<HubCommand>;
}

export const stay = (model: HubModel): HubNext => ({ model, commands: [] });

export const doing = (
	model: HubModel,
	...commands: ReadonlyArray<HubCommand>
): HubNext => ({ model, commands });

export const andThen = (
	first: HubNext,
	then: (model: HubModel) => HubNext
): HubNext => {
	const second = then(first.model);

	return {
		model: second.model,
		commands: [...first.commands, ...second.commands],
	};
};

export const lostConnection = (model: HubModel): HubNext =>
	model.isOnline
		? doing({ ...model, isOnline: false }, TryAgainCommand.make())
		: stay(model);

export const networkChanges = HtmlSubscription.onConnectivity((online) =>
	online ? HubMessage.WentOnline() : HubMessage.WentOffline()
);
