import * as Domain from "@alchemy.run/domain";
import { AbandonGrab as AbandonGrabCommand } from "@prosody/domain/Acquisition/AbandonGrab.command";
import { DismissAuthorRelease as DismissAuthorReleaseCommand } from "@prosody/domain/Acquisition/DismissAuthorRelease.command";
import { GrabRelease as GrabReleaseCommand } from "@prosody/domain/Acquisition/GrabRelease.command";
import { ReleasePayload as ReleasePayloadCommand } from "@prosody/domain/Acquisition/ReleasePayload.command";
import { ResumeGrab as ResumeGrabCommand } from "@prosody/domain/Acquisition/ResumeGrab.command";
import { SearchAgain as SearchAgainCommand } from "@prosody/domain/Acquisition/SearchAgain.command";
import { UnwatchAuthor as UnwatchAuthorCommand } from "@prosody/domain/Acquisition/UnwatchAuthor.command";
import { WantBook as WantBookCommand } from "@prosody/domain/Acquisition/WantBook.command";
import { WatchAuthor as WatchAuthorCommand } from "@prosody/domain/Acquisition/WatchAuthor.command";
import { WithdrawWant as WithdrawWantCommand } from "@prosody/domain/Acquisition/WithdrawWant.command";
import { RemoveImport as RemoveImportCommand } from "@prosody/domain/Import/RemoveImport.command";
import { SaveImport as SaveImportCommand } from "@prosody/domain/Import/SaveImport.command";
import { CorrectTitle as CorrectTitleCommand } from "@prosody/domain/Library/CorrectTitle.command";
import { RealignNarration as RealignNarrationCommand } from "@prosody/domain/Narration/RealignNarration.command";
import { ReaderApi } from "@prosody/domain/ReaderApi.api";
import { FinishBook as FinishBookCommand } from "@prosody/domain/Reading/FinishBook.command";
import { KeepPlace as KeepPlaceCommand } from "@prosody/domain/Reading/KeepPlace.command";
import { OpenBook as OpenBookCommand } from "@prosody/domain/Reading/OpenBook.command";
import { RemakeCopy as RemakeCopyCommand } from "@prosody/domain/Reading/RemakeCopy.command";
import { SetAside as SetAsideCommand } from "@prosody/domain/Reading/SetAside.command";
import { SignedOut } from "@prosody/domain/Session.middleware";
import {
	Cause,
	Context,
	Effect,
	Layer,
	Option,
	Ref,
	Schema,
	Stream,
} from "effect";
import { SecureRandom } from "effect/crypto";
import { Socket } from "effect/socket";
import { Command, Subscription, UiSchema } from "effect/ui";

export type Reader = Domain.Api.ClientKey<"ReaderApi">;

export type ReaderApiClient = (typeof ReaderApi)["Client"]["Service"];

export const CommandIds = Schema.Struct({
	session: Schema.String,
	sent: Schema.Int,
});

export type CommandIds = typeof CommandIds.Type;

export const next = (ids: CommandIds) => ({
	commandId: `${ids.session}:${ids.sent}`,
	commandIds: CommandIds.make({ session: ids.session, sent: ids.sent + 1 }),
});

const allocationOf = (ids: CommandIds) => next(ids);

export const Receipt = Schema.Struct({
	stream: Schema.String,
	version: Schema.Int,
});

export type Receipt = typeof Receipt.Type;

const UnknownFailure = Schema.TaggedStruct("Unknown", {});

export type FailureSchema<C extends Domain.Command.Any> = UiSchema.TaggedEnum<{
	readonly Rejected: Schema.TaggedStruct<
		"Rejected",
		{ readonly rejection: Schema.Union<C["rejects"]> }
	>;
	readonly Denied: Schema.TaggedStruct<
		"Denied",
		{ readonly error: typeof SignedOut }
	>;
	readonly Unknown: typeof UnknownFailure;
}>;

export type OutcomeSchema<C extends Domain.Command.Any> = UiSchema.TaggedEnum<{
	readonly Succeeded: Schema.TaggedStruct<
		"Succeeded",
		{
			readonly commandId: typeof Schema.String;
			readonly reply: typeof Schema.Void;
			readonly receipt: typeof Receipt;
		}
	>;
	readonly Failed: Schema.TaggedStruct<
		"Failed",
		{
			readonly commandId: typeof Schema.String;
			readonly failure: FailureSchema<C>;
		}
	>;
}>;

export const failureOf = <C extends Domain.Command.Any>(
	command: C
): FailureSchema<C> =>
	UiSchema.TaggedEnum({
		Rejected: { rejection: Schema.Union<C["rejects"]>(command.rejects) },
		Denied: { error: SignedOut },
		Unknown: {},
	});

export const outcomeOf = <C extends Domain.Command.Any>(
	command: C
): OutcomeSchema<C> =>
	UiSchema.TaggedEnum({
		Succeeded: {
			commandId: Schema.String,
			reply: Schema.Void,
			receipt: Receipt,
		},
		Failed: { commandId: Schema.String, failure: failureOf(command) },
	});

export type Failure<C extends Domain.Command.Any> = FailureSchema<C>["Type"];

export type Outcome<C extends Domain.Command.Any> = OutcomeSchema<C>["Type"];

export const classify = <C extends Domain.Command.Any>(
	command: C,
	cause: Cause.Cause<unknown>
): Failure<C> => {
	const failure = failureOf(command);

	if (Cause.hasDies(cause)) {
		return failure.Unknown();
	}

	const error = Cause.findErrorOption(cause);

	if (Option.isNone(error)) {
		return failure.Unknown();
	}

	if (Schema.is(failure.cases.Rejected.fields.rejection)(error.value)) {
		return failure.Rejected({ rejection: error.value });
	}

	if (Schema.is(SignedOut)(error.value)) {
		return failure.Denied({ error: error.value });
	}

	return failure.Unknown();
};

const pairOf = (ids: CommandIds): readonly [string, CommandIds] => {
	const allocated = allocationOf(ids);

	return [allocated.commandId, allocated.commandIds];
};

const isClassified = (cause: Cause.Cause<unknown>): boolean =>
	Cause.hasFails(cause) || Cause.hasDies(cause);

export class CommandLedger extends Context.Service<
	CommandLedger,
	{ readonly next: Effect.Effect<string> }
>()("prosody/CommandLedger", {
	make: Effect.gen(function* () {
		const random = yield* SecureRandom.SecureRandom;
		const session = yield* random.uuidV4();
		const ids = yield* Ref.make(CommandIds.make({ session, sent: 0 }));

		const allocate = Ref.modify(ids, pairOf).pipe(
			Effect.withSpan("CommandLedger.next")
		);

		return { next: allocate };
	}),
}) {
	static readonly layer = Layer.effect(this, this.make).pipe(
		Layer.provide(SecureRandom.layerWebCrypto)
	);
}

export interface Snapshot<State> {
	readonly state: Option.Option<NonNullable<State>>;
	readonly cursor: number;
}

export interface Watchable<Key, State, E> {
	readonly watch: (key: Key) => Stream.Stream<Domain.Read.Snapshot<State>, E>;
}

export interface CommandCall {
	readonly stream: string;
	readonly version: number;
}

export const snapshotOf = <State>(
	frame: Domain.Read.Snapshot<State>
): Snapshot<State> => ({
	state: Option.fromNullishOr(frame.state),
	cursor: frame.cursor,
});

export const outcomeOfCall = <C extends Domain.Command.Any, E>(
	command: C,
	commandId: string,
	call: Effect.Effect<CommandCall, E>
): Effect.Effect<Outcome<C>> => {
	const outcome = outcomeOf(command);

	return call.pipe(
		Effect.map(({ stream, version }): Outcome<C> =>
			outcome.Succeeded({
				commandId,
				reply: undefined,
				receipt: { stream, version },
			})
		),
		Effect.catchCause((cause) =>
			isClassified(cause)
				? Effect.succeed(
						outcome.Failed({
							commandId,
							failure: classify(command, cause),
						})
					)
				: Effect.interrupt
		)
	);
};

const Protocol = Layer.unwrap(
	Effect.sync(() => Domain.protocolWebSocket(`${location.origin}/api`))
).pipe(Layer.provide(Socket.layerWebSocketConstructorGlobal));

export class ReaderClient extends Context.Service<
	ReaderClient,
	{
		readonly perform: <C extends Domain.Command.Any, E>(
			command: C,
			commandId: string,
			call: (client: ReaderApiClient) => Effect.Effect<CommandCall, E>
		) => Effect.Effect<Outcome<C>>;
		readonly watch: <Key, State, E>(
			select: (client: ReaderApiClient) => Watchable<Key, State, E>,
			key: Key
		) => Stream.Stream<Snapshot<State>, E>;
	}
>()("prosody/ReaderClient", {
	make: Effect.gen(function* () {
		const client = yield* ReaderApi.Client;

		const perform = Effect.fn("ReaderClient.perform")(function* <
			C extends Domain.Command.Any,
			E,
		>(
			command: C,
			commandId: string,
			call: (api: ReaderApiClient) => Effect.Effect<CommandCall, E>
		): Effect.fn.Return<Outcome<C>> {
			return yield* outcomeOfCall(command, commandId, call(client));
		});

		const watch = <Key, State, E>(
			select: (api: ReaderApiClient) => Watchable<Key, State, E>,
			key: Key
		): Stream.Stream<Snapshot<State>, E> =>
			select(client)
				.watch(key)
				.pipe(Stream.map(snapshotOf), Stream.withSpan("ReaderClient.watch"));

		return { perform, watch };
	}),
}) {
	static readonly layer = Layer.effect(this, this.make).pipe(
		Layer.provide(ReaderApi.layerClient),
		Layer.provide(Protocol)
	);
}

export interface CommandArgs<Input> {
	readonly input: Input;
	readonly commandId?: string | undefined;
}

const performWith = <C extends Domain.Command.Any, Input, E>(
	command: C,
	call: (
		client: ReaderApiClient
	) => (
		input: Input,
		options: Domain.Api.CommandOptions
	) => Effect.Effect<CommandCall, E>
): Effect.Effect<
	(args: CommandArgs<Input>) => Effect.Effect<Outcome<C>>,
	never,
	ReaderClient | CommandLedger
> =>
	Effect.gen(function* () {
		const reader = yield* ReaderClient;
		const ledger = yield* CommandLedger;

		return (args: CommandArgs<Input>): Effect.Effect<Outcome<C>> =>
			Effect.gen(function* () {
				const commandId = args.commandId ?? (yield* ledger.next);

				return yield* reader.perform(command, commandId, (client) =>
					call(client)(args.input, { commandId })
				);
			});
	});

const argsOf = <Input extends Schema.Top>(input: Input) => ({
	input: Schema.toType(input),
	commandId: Schema.optional(Schema.String),
});

export const WantBookOutcome = outcomeOf(WantBookCommand);

export class WantBook extends Command.Service<WantBook>()("WantBook", {
	args: argsOf(WantBookCommand.rpc.payloadSchema.fields.input),
	success: WantBookOutcome,
}) {
	static readonly layer = this.toLayer(
		performWith(WantBookCommand, (client) => client.WantBook)
	);
}

export const WithdrawWantOutcome = outcomeOf(WithdrawWantCommand);

export class WithdrawWant extends Command.Service<WithdrawWant>()(
	"WithdrawWant",
	{
		args: argsOf(WithdrawWantCommand.rpc.payloadSchema.fields.input),
		success: WithdrawWantOutcome,
	}
) {
	static readonly layer = this.toLayer(
		performWith(WithdrawWantCommand, (client) => client.WithdrawWant)
	);
}

export const SearchAgainOutcome = outcomeOf(SearchAgainCommand);

export class SearchAgain extends Command.Service<SearchAgain>()("SearchAgain", {
	args: argsOf(SearchAgainCommand.rpc.payloadSchema.fields.input),
	success: SearchAgainOutcome,
}) {
	static readonly layer = this.toLayer(
		performWith(SearchAgainCommand, (client) => client.SearchAgain)
	);
}

export const CorrectTitleOutcome = outcomeOf(CorrectTitleCommand);

export class CorrectTitle extends Command.Service<CorrectTitle>()(
	"CorrectTitle",
	{
		args: argsOf(CorrectTitleCommand.rpc.payloadSchema.fields.input),
		success: CorrectTitleOutcome,
	}
) {
	static readonly layer = this.toLayer(
		performWith(CorrectTitleCommand, (client) => client.CorrectTitle)
	);
}

export const GrabReleaseOutcome = outcomeOf(GrabReleaseCommand);

export class GrabRelease extends Command.Service<GrabRelease>()("GrabRelease", {
	args: argsOf(GrabReleaseCommand.rpc.payloadSchema.fields.input),
	success: GrabReleaseOutcome,
}) {
	static readonly layer = this.toLayer(
		performWith(GrabReleaseCommand, (client) => client.GrabRelease)
	);
}

export const ResumeGrabOutcome = outcomeOf(ResumeGrabCommand);

export class ResumeGrab extends Command.Service<ResumeGrab>()("ResumeGrab", {
	args: argsOf(ResumeGrabCommand.rpc.payloadSchema.fields.input),
	success: ResumeGrabOutcome,
}) {
	static readonly layer = this.toLayer(
		performWith(ResumeGrabCommand, (client) => client.ResumeGrab)
	);
}

export const AbandonGrabOutcome = outcomeOf(AbandonGrabCommand);

export class AbandonGrab extends Command.Service<AbandonGrab>()("AbandonGrab", {
	args: argsOf(AbandonGrabCommand.rpc.payloadSchema.fields.input),
	success: AbandonGrabOutcome,
}) {
	static readonly layer = this.toLayer(
		performWith(AbandonGrabCommand, (client) => client.AbandonGrab)
	);
}

export const ReleasePayloadOutcome = outcomeOf(ReleasePayloadCommand);

export class ReleasePayload extends Command.Service<ReleasePayload>()(
	"ReleasePayload",
	{
		args: argsOf(ReleasePayloadCommand.rpc.payloadSchema.fields.input),
		success: ReleasePayloadOutcome,
	}
) {
	static readonly layer = this.toLayer(
		performWith(ReleasePayloadCommand, (client) => client.ReleasePayload)
	);
}

export const WatchAuthorOutcome = outcomeOf(WatchAuthorCommand);

export class WatchAuthor extends Command.Service<WatchAuthor>()("WatchAuthor", {
	args: argsOf(WatchAuthorCommand.rpc.payloadSchema.fields.input),
	success: WatchAuthorOutcome,
}) {
	static readonly layer = this.toLayer(
		performWith(WatchAuthorCommand, (client) => client.WatchAuthor)
	);
}

export const UnwatchAuthorOutcome = outcomeOf(UnwatchAuthorCommand);

export class UnwatchAuthor extends Command.Service<UnwatchAuthor>()(
	"UnwatchAuthor",
	{
		args: argsOf(UnwatchAuthorCommand.rpc.payloadSchema.fields.input),
		success: UnwatchAuthorOutcome,
	}
) {
	static readonly layer = this.toLayer(
		performWith(UnwatchAuthorCommand, (client) => client.UnwatchAuthor)
	);
}

export const DismissAuthorReleaseOutcome = outcomeOf(
	DismissAuthorReleaseCommand
);

export class DismissAuthorRelease extends Command.Service<DismissAuthorRelease>()(
	"DismissAuthorRelease",
	{
		args: argsOf(DismissAuthorReleaseCommand.rpc.payloadSchema.fields.input),
		success: DismissAuthorReleaseOutcome,
	}
) {
	static readonly layer = this.toLayer(
		performWith(
			DismissAuthorReleaseCommand,
			(client) => client.DismissAuthorRelease
		)
	);
}

export const RealignNarrationOutcome = outcomeOf(RealignNarrationCommand);

export class RealignNarration extends Command.Service<RealignNarration>()(
	"RealignNarration",
	{
		args: argsOf(RealignNarrationCommand.rpc.payloadSchema.fields.input),
		success: RealignNarrationOutcome,
	}
) {
	static readonly layer = this.toLayer(
		performWith(RealignNarrationCommand, (client) => client.RealignNarration)
	);
}

export const RemakeCopyOutcome = outcomeOf(RemakeCopyCommand);

export class RemakeCopy extends Command.Service<RemakeCopy>()("RemakeCopy", {
	args: argsOf(RemakeCopyCommand.rpc.payloadSchema.fields.input),
	success: RemakeCopyOutcome,
}) {
	static readonly layer = this.toLayer(
		performWith(RemakeCopyCommand, (client) => client.RemakeCopy)
	);
}

export const KeepPlaceOutcome = outcomeOf(KeepPlaceCommand);

export class KeepPlace extends Command.Service<KeepPlace>()("KeepPlace", {
	args: argsOf(KeepPlaceCommand.rpc.payloadSchema.fields.input),
	success: KeepPlaceOutcome,
}) {
	static readonly layer = this.toLayer(
		performWith(KeepPlaceCommand, (client) => client.KeepPlace)
	);
}

export const OpenBookOutcome = outcomeOf(OpenBookCommand);

export class OpenBook extends Command.Service<OpenBook>()("OpenBook", {
	args: argsOf(OpenBookCommand.rpc.payloadSchema.fields.input),
	success: OpenBookOutcome,
}) {
	static readonly layer = this.toLayer(
		performWith(OpenBookCommand, (client) => client.OpenBook)
	);
}

export const FinishBookOutcome = outcomeOf(FinishBookCommand);

export class FinishBook extends Command.Service<FinishBook>()("FinishBook", {
	args: argsOf(FinishBookCommand.rpc.payloadSchema.fields.input),
	success: FinishBookOutcome,
}) {
	static readonly layer = this.toLayer(
		performWith(FinishBookCommand, (client) => client.FinishBook)
	);
}

export const SetAsideOutcome = outcomeOf(SetAsideCommand);

export class SetAside extends Command.Service<SetAside>()("SetAside", {
	args: argsOf(SetAsideCommand.rpc.payloadSchema.fields.input),
	success: SetAsideOutcome,
}) {
	static readonly layer = this.toLayer(
		performWith(SetAsideCommand, (client) => client.SetAside)
	);
}

export const SaveImportOutcome = outcomeOf(SaveImportCommand);

export class SaveImport extends Command.Service<SaveImport>()("SaveImport", {
	args: argsOf(SaveImportCommand.rpc.payloadSchema.fields.input),
	success: SaveImportOutcome,
}) {
	static readonly layer = this.toLayer(
		performWith(SaveImportCommand, (client) => client.SaveImport)
	);
}

export const RemoveImportOutcome = outcomeOf(RemoveImportCommand);

export class RemoveImport extends Command.Service<RemoveImport>()(
	"RemoveImport",
	{
		args: argsOf(RemoveImportCommand.rpc.payloadSchema.fields.input),
		success: RemoveImportOutcome,
	}
) {
	static readonly layer = this.toLayer(
		performWith(RemoveImportCommand, (client) => client.RemoveImport)
	);
}

export const DomainCommands = Layer.mergeAll(
	WantBook.layer,
	WithdrawWant.layer,
	SearchAgain.layer,
	CorrectTitle.layer,
	GrabRelease.layer,
	ResumeGrab.layer,
	AbandonGrab.layer,
	ReleasePayload.layer,
	WatchAuthor.layer,
	UnwatchAuthor.layer,
	DismissAuthorRelease.layer,
	RealignNarration.layer,
	RemakeCopy.layer,
	KeepPlace.layer,
	OpenBook.layer,
	FinishBook.layer,
	SetAside.layer,
	SaveImport.layer,
	RemoveImport.layer
).pipe(Layer.provide([ReaderClient.layer, CommandLedger.layer]));

export interface WatchHandlers<State, E, Msg> {
	readonly toMessage: (snapshot: Snapshot<State>) => Msg;
	readonly onFailure: (error: E) => Msg;
	readonly onDefect: (cause: Cause.Cause<unknown>) => Msg;
}

export interface WatchDeps<Key> {
	readonly key: Key;
	readonly isEnabled: boolean;
}

export const messagesOf = <State, E, Msg, R>(
	snapshots: Stream.Stream<Snapshot<State>, E, R>,
	on: WatchHandlers<State, E, Msg>
): Stream.Stream<Msg, never, R> =>
	snapshots.pipe(
		Stream.map(on.toMessage),
		Stream.catchCause((cause) => {
			if (Cause.hasDies(cause)) {
				return Stream.succeed(on.onDefect(cause));
			}

			return Option.match(Cause.findErrorOption(cause), {
				onNone: () => Stream.fromEffect(Effect.interrupt),
				onSome: (error) => Stream.succeed(on.onFailure(error)),
			});
		})
	);

export const watchStream = <Key, State, E, Msg>(
	select: (client: ReaderApiClient) => Watchable<Key, State, E>,
	key: Key,
	on: WatchHandlers<State, E, Msg>
): Stream.Stream<Msg, never, ReaderClient> =>
	messagesOf(
		Stream.unwrap(
			Effect.gen(function* () {
				const reader = yield* ReaderClient;

				return reader.watch(select, key);
			})
		),
		on
	);

export const watchView = <Key extends Subscription.Dep, State, E, Msg>(
	name: string,
	select: (client: ReaderApiClient) => Watchable<Key, State, E>,
	deps: WatchDeps<Key>,
	on: WatchHandlers<State, E, Msg>
): Subscription.Subscription<Msg, ReaderClient> =>
	Subscription.make(name, [deps.key, deps.isEnabled], ([key, isEnabled]) =>
		isEnabled ? watchStream(select, key, on) : Stream.empty
	);
