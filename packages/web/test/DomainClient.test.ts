import { assert, describe, expect, it } from "@effect/vitest";
import { AbandonGrab as AbandonGrabCommand } from "@prosody/domain/Acquisition/AbandonGrab.command";
import { DismissAuthorRelease as DismissAuthorReleaseCommand } from "@prosody/domain/Acquisition/DismissAuthorRelease.command";
import { GrabRelease as GrabReleaseCommand } from "@prosody/domain/Acquisition/GrabRelease.command";
import { ReleasePayload as ReleasePayloadCommand } from "@prosody/domain/Acquisition/ReleasePayload.command";
import { ResumeGrab as ResumeGrabCommand } from "@prosody/domain/Acquisition/ResumeGrab.command";
import { SearchAgain as SearchAgainCommand } from "@prosody/domain/Acquisition/SearchAgain.command";
import { UnwatchAuthor as UnwatchAuthorCommand } from "@prosody/domain/Acquisition/UnwatchAuthor.command";
import { WantBook as WantBookCommand } from "@prosody/domain/Acquisition/WantBook.command";
import { WatchAuthor as WatchAuthorCommand } from "@prosody/domain/Acquisition/WatchAuthor.command";
import {
	NotWanted,
	WithdrawWant as WithdrawWantCommand,
} from "@prosody/domain/Acquisition/WithdrawWant.command";
import { RemoveImport as RemoveImportCommand } from "@prosody/domain/Import/RemoveImport.command";
import { SaveImport as SaveImportCommand } from "@prosody/domain/Import/SaveImport.command";
import { CorrectTitle as CorrectTitleCommand } from "@prosody/domain/Library/CorrectTitle.command";
import { RealignNarration as RealignNarrationCommand } from "@prosody/domain/Narration/RealignNarration.command";
import { ReaderApi } from "@prosody/domain/ReaderApi.api";
import { FinishBook as FinishBookCommand } from "@prosody/domain/Reading/FinishBook.command";
import {
	KeepPlace as KeepPlaceCommand,
	StalePlace,
} from "@prosody/domain/Reading/KeepPlace.command";
import { OpenBook as OpenBookCommand } from "@prosody/domain/Reading/OpenBook.command";
import { ReadingId } from "@prosody/domain/Reading/Reading.id";
import { RemakeCopy as RemakeCopyCommand } from "@prosody/domain/Reading/RemakeCopy.command";
import { Sentence } from "@prosody/domain/Reading/Sentence";
import { SetAside as SetAsideCommand } from "@prosody/domain/Reading/SetAside.command";
import {
	Forbidden,
	Session,
	SignedOut,
} from "@prosody/domain/Session.middleware";
import { Cause, Effect, Exit, Layer, Option, Schema, Stream } from "effect";
import { SecureRandom } from "effect/crypto";
import { Command } from "effect/ui";

import {
	AbandonGrab,
	CommandIds,
	CommandLedger,
	CorrectTitle,
	DismissAuthorRelease,
	DomainCommands,
	FinishBook,
	GrabRelease,
	KeepPlace,
	KeepPlaceOutcome,
	OpenBook,
	outcomeOfCall,
	RealignNarration,
	ReaderClient,
	ReleasePayload,
	RemakeCopy,
	RemoveImport,
	ResumeGrab,
	SaveImport,
	SearchAgain,
	SetAside,
	UnwatchAuthor,
	WantBook,
	WatchAuthor,
	WithdrawWant,
	messagesOf,
	next as nextIds,
	snapshotOf,
	watchView,
} from "../src/Prosody.ts";
import type { Snapshot } from "../src/Prosody.ts";

const RECEIPT = { stream: "Reading/u-ada:w-alice", version: 7 };

const reading = ReadingId.make("u-ada:w-alice");

const otherReading = ReadingId.make("u-ada:w-bob");

const place = {
	sentence: Sentence.make("OEBPS/ch1.xhtml#ps-1"),
	time: 12.5,
	page: null,
	progress: 0.1,
	at: 1000,
};

const failureOfOutcome = (
	outcome: typeof KeepPlaceOutcome.Type
): Option.Option<string> =>
	KeepPlaceOutcome.match(outcome, {
		Succeeded: () => Option.none(),
		Failed: ({ failure }) => Option.some(failure._tag),
	});

const outcomeAfter = <E>(call: Effect.Effect<typeof RECEIPT, E>) =>
	outcomeOfCall(KeepPlaceCommand, "s:0", call);

const KeepPlaceFailure = KeepPlaceOutcome.cases.Failed.fields.failure;

const sessionOf = (commandId: string | undefined): string =>
	(commandId ?? "").split(":")[0] ?? "";

const withLedger = Effect.provide(CommandLedger.layer);

const withRandom = Effect.provide(SecureRandom.layerWebCrypto);

describe("command ids", () => {
	it("allocate the session and count without reading the clock", () => {
		const ids = CommandIds.make({ session: "s", sent: 4 });
		const allocated = nextIds(ids);

		expect(allocated).toStrictEqual({
			commandId: "s:4",
			commandIds: { session: "s", sent: 5 },
		});
		expect(ids).toStrictEqual({ session: "s", sent: 4 });
	});

	it.effect("come from the ledger in order, from one session", () =>
		Effect.gen(function* () {
			const ledger = yield* CommandLedger;
			const ids = [yield* ledger.next, yield* ledger.next, yield* ledger.next];
			const session = sessionOf(ids[0]);

			assert.deepStrictEqual(ids, [
				`${session}:0`,
				`${session}:1`,
				`${session}:2`,
			]);
			assert.match(session, /^[0-9a-f-]{36}$/u);
		}).pipe(withLedger)
	);

	it.effect("never repeat across two ledgers", () =>
		Effect.gen(function* () {
			const first = yield* CommandLedger.make;
			const second = yield* CommandLedger.make;
			const one = yield* first.next;
			const other = yield* second.next;

			assert.notStrictEqual(one, other);
			assert.match(one, /:0$/u);
			assert.match(other, /:0$/u);
		}).pipe(withRandom)
	);
});

describe("command outcomes", () => {
	it.effect("succeed with the command id and the receipt", () =>
		Effect.gen(function* () {
			const outcome = yield* outcomeAfter(Effect.succeed(RECEIPT));

			assert.deepStrictEqual(
				outcome,
				KeepPlaceOutcome.Succeeded({
					commandId: "s:0",
					reply: undefined,
					receipt: RECEIPT,
				})
			);
		})
	);

	it.effect("treat a declared rejection as Rejected", () =>
		Effect.gen(function* () {
			const stale = new StalePlace({ keptAt: 3 });
			const outcome = yield* outcomeAfter(Effect.fail(stale));

			assert.deepStrictEqual(
				outcome,
				KeepPlaceOutcome.Failed({
					commandId: "s:0",
					failure: KeepPlaceFailure.Rejected({ rejection: stale }),
				})
			);
		})
	);

	it.effect("treat Forbidden, a rejection, as Rejected", () =>
		Effect.gen(function* () {
			const outcome = yield* outcomeAfter(Effect.fail(new Forbidden()));

			assert.deepStrictEqual(
				failureOfOutcome(outcome),
				Option.some("Rejected")
			);
		})
	);

	it.effect("treat SignedOut from the session middleware as Denied", () =>
		Effect.gen(function* () {
			const signedOut = new SignedOut();
			const outcome = yield* outcomeAfter(Effect.fail(signedOut));

			assert.deepStrictEqual(
				outcome,
				KeepPlaceOutcome.Failed({
					commandId: "s:0",
					failure: KeepPlaceFailure.Denied({ error: signedOut }),
				})
			);
		})
	);

	it.effect("treat a transport failure as Unknown", () =>
		Effect.gen(function* () {
			const outcome = yield* outcomeAfter(Effect.fail("socket closed"));

			assert.deepStrictEqual(failureOfOutcome(outcome), Option.some("Unknown"));
		})
	);

	it.effect("treat a rejection this command does not declare as Unknown", () =>
		Effect.gen(function* () {
			const outcome = yield* outcomeAfter(Effect.fail(new NotWanted()));

			assert.deepStrictEqual(failureOfOutcome(outcome), Option.some("Unknown"));
		})
	);

	it.effect("treat a defect as Unknown, even beside a rejection", () =>
		Effect.gen(function* () {
			const died = yield* outcomeAfter(Effect.die("boom"));

			const both = yield* outcomeAfter(
				Effect.failCause(
					Cause.combine(
						Cause.fail(new StalePlace({ keptAt: 1 })),
						Cause.die("boom")
					)
				)
			);

			assert.deepStrictEqual(failureOfOutcome(died), Option.some("Unknown"));
			assert.deepStrictEqual(failureOfOutcome(both), Option.some("Unknown"));
		})
	);

	it.effect("let an interruption through", () =>
		Effect.gen(function* () {
			const exit = yield* Effect.exit(outcomeAfter(Effect.interrupt));

			assert.isTrue(Exit.hasInterrupts(exit));
		})
	);
});

const sent: Array<string> = [];

const ReaderStub = Layer.succeed(
	ReaderClient,
	ReaderClient.of({
		perform: (command, commandId) => {
			sent.push(commandId);

			return outcomeOfCall(command, commandId, Effect.succeed(RECEIPT));
		},
		watch: () => Stream.die("the watch is not connected"),
	})
);

const withKeepPlace = Effect.provide(
	KeepPlace.layer.pipe(Layer.provide([ReaderStub, CommandLedger.layer]))
);

const withReader = Effect.provide(ReaderStub);

const PAIRS = [
	[WantBook, WantBookCommand],
	[WithdrawWant, WithdrawWantCommand],
	[SearchAgain, SearchAgainCommand],
	[CorrectTitle, CorrectTitleCommand],
	[GrabRelease, GrabReleaseCommand],
	[ResumeGrab, ResumeGrabCommand],
	[AbandonGrab, AbandonGrabCommand],
	[ReleasePayload, ReleasePayloadCommand],
	[WatchAuthor, WatchAuthorCommand],
	[UnwatchAuthor, UnwatchAuthorCommand],
	[DismissAuthorRelease, DismissAuthorReleaseCommand],
	[RealignNarration, RealignNarrationCommand],
	[RemakeCopy, RemakeCopyCommand],
	[KeepPlace, KeepPlaceCommand],
	[OpenBook, OpenBookCommand],
	[FinishBook, FinishBookCommand],
	[SetAside, SetAsideCommand],
	[SaveImport, SaveImportCommand],
	[RemoveImport, RemoveImportCommand],
] as const;

describe("the domain commands", () => {
	it("are named for their domain command, one for each the Api serves", () => {
		expect(PAIRS.map(([service]) => Command.nameOf(service))).toStrictEqual(
			PAIRS.map(([, command]) => command.tag)
		);
		expect(
			ReaderApi.commands.map((command) => command.tag).toSorted()
		).toStrictEqual(PAIRS.map(([, command]) => command.tag).toSorted());
		expect(Layer.isLayer(DomainCommands)).toBeTruthy();
	});

	it("are all behind the session, so a denial is always SignedOut", () => {
		expect(PAIRS.map(([, command]) => command.middleware)).toStrictEqual(
			PAIRS.map(() => [Session])
		);
	});

	it.effect("take the next id from the ledger, or keep the one given", () =>
		Effect.gen(function* () {
			sent.length = 0;

			const first = yield* KeepPlace.make({
				input: { reading, ...place },
			}).effect;

			const second = yield* KeepPlace.make({
				input: { reading, ...place },
			}).effect;

			const given = yield* KeepPlace.make({
				input: { reading, ...place },
				commandId: "kept:9",
			}).effect;

			const session = sessionOf(sent[0]);

			assert.deepStrictEqual(sent, [`${session}:0`, `${session}:1`, "kept:9"]);
			assert.deepStrictEqual(
				[first, second, given].map((outcome) => outcome.commandId),
				sent
			);
		}).pipe(withKeepPlace)
	);
});

const PlaceState = Schema.Struct({ place: Schema.NullOr(Schema.String) });

type PlaceSnapshot = Snapshot<typeof PlaceState.Type | null>;

type Heard =
	| { readonly kind: "snapshot"; readonly snapshot: PlaceSnapshot }
	| { readonly kind: "failure"; readonly reason: string }
	| { readonly kind: "defect"; readonly died: boolean };

const handlers = {
	toMessage: (snapshot: PlaceSnapshot): Heard => ({
		kind: "snapshot",
		snapshot,
	}),
	onFailure: (error: SignedOut | Forbidden): Heard => ({
		kind: "failure",
		reason: error._tag,
	}),
	onDefect: (cause: Cause.Cause<unknown>): Heard => ({
		kind: "defect",
		died: Cause.hasDies(cause),
	}),
};

const placeWatch = (key: ReadingId, isEnabled: boolean) =>
	watchView(
		"place",
		(client) => client.Place,
		{ key, isEnabled },
		{
			toMessage: (snapshot): Heard => ({
				kind: "failure",
				reason: `cursor ${snapshot.cursor}`,
			}),
			onFailure: (error): Heard => ({ kind: "failure", reason: error._tag }),
			onDefect: (cause): Heard => ({
				kind: "defect",
				died: Cause.hasDies(cause),
			}),
		}
	);

const snapshots = Stream.make(
	snapshotOf<typeof PlaceState.Type | null>({ state: null, cursor: 0 }),
	snapshotOf<typeof PlaceState.Type | null>({
		state: { place: "p" },
		cursor: 1,
	})
);

const interrupted = Stream.fromEffect(Effect.interrupt).pipe(
	Stream.mapError((failure: SignedOut | Forbidden) => failure),
	Stream.map((): PlaceSnapshot => ({
		state: Option.none(),
		cursor: 0,
	}))
);

describe("watching a view", () => {
	it("turns absent state into None and keeps the cursor", () => {
		expect(snapshotOf({ state: null, cursor: 0 })).toStrictEqual({
			state: Option.none(),
			cursor: 0,
		});
		expect(snapshotOf({ state: { place: "p" }, cursor: 4 })).toStrictEqual({
			state: Option.some({ place: "p" }),
			cursor: 4,
		});
	});

	it.effect("passes each snapshot on", () =>
		Effect.gen(function* () {
			const heard = yield* Stream.runCollect(messagesOf(snapshots, handlers));

			assert.deepStrictEqual(heard, [
				{ kind: "snapshot", snapshot: { state: Option.none(), cursor: 0 } },
				{
					kind: "snapshot",
					snapshot: { state: Option.some({ place: "p" }), cursor: 1 },
				},
			]);
		})
	);

	it.effect("reports a typed failure apart from a defect", () =>
		Effect.gen(function* () {
			const failed = yield* Stream.runCollect(
				messagesOf(
					Stream.fail<SignedOut | Forbidden>(new SignedOut()),
					handlers
				)
			);

			const died = yield* Stream.runCollect(
				messagesOf(
					Stream.die("socket gone").pipe(
						Stream.mapError((failure: SignedOut | Forbidden) => failure)
					),
					handlers
				)
			);

			assert.deepStrictEqual(failed, [
				{ kind: "failure", reason: "SignedOut" },
			]);
			assert.deepStrictEqual(died, [{ kind: "defect", died: true }]);
		})
	);

	it.effect("lets an interruption through", () =>
		Effect.gen(function* () {
			const exit = yield* Effect.exit(
				Stream.runCollect(messagesOf(interrupted, handlers))
			);

			assert.isTrue(Exit.hasInterrupts(exit));
		})
	);

	it("restarts only when the key or enablement changes", () => {
		expect(placeWatch(reading, true).key).toBe(placeWatch(reading, true).key);
		expect(placeWatch(reading, true).key).not.toBe(
			placeWatch(reading, false).key
		);
		expect(placeWatch(reading, true).key).not.toBe(
			placeWatch(otherReading, true).key
		);
		expect(placeWatch(reading, true).deps).toStrictEqual([reading, true]);
	});

	it.effect(
		"sends nothing while disabled, and reaches the client while enabled",
		() =>
			Effect.gen(function* () {
				const disabled = yield* Stream.runCollect(
					placeWatch(reading, false).stream
				);

				const enabled = yield* Stream.runCollect(
					placeWatch(reading, true).stream
				);

				assert.deepStrictEqual(disabled, []);
				assert.deepStrictEqual(enabled, [{ kind: "defect", died: true }]);
			}).pipe(withReader)
	);
});
