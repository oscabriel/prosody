import { WorkId } from "@prosody/domain/Library/Work.id";
import { ReaderId } from "@prosody/domain/Reader.id";
import type { Timeline } from "@prosody/domain/Reading/Copy";
import { Sentence } from "@prosody/domain/Reading/Sentence";
import { SpeechVersion } from "@prosody/domain/Reading/Speech";
import type { SpeechPlan, SpeechStatus } from "@prosody/domain/Reading/Speech";
import {
	Duration,
	Effect,
	Equal,
	Fiber,
	Match,
	Option,
	Schema,
	Stream,
} from "effect";
import { Command, Component, Subscription } from "effect/ui";

import { FocusPageIfLost } from "./Dom.ts";
import { HubRequest } from "./HubContract.ts";
import type { HubShared } from "./HubContract.ts";
import {
	dropSpeech,
	isSpeechBegun,
	isStillReader,
	keepSpeech,
	keptSpeechVersion,
} from "./KeptSpeech.ts";
import { keptText } from "./KeptText.ts";
import { Book, Section } from "./Model.ts";
import type { RoomPanel } from "./Model.ts";
import { firstShownIn, pageNow, pageOf, pagerIn } from "./Pager.ts";
import {
	changeSpeech,
	cued,
	hasDocument,
	heardIn,
	isSettled,
	ReleasePassages,
	same,
	steered,
	TRY_AGAIN,
	underway,
	withWhole,
} from "./PassagePlay.ts";
import type { Heard } from "./PassagePlay.ts";
import {
	firstSentenceAt,
	isUnderway,
	passagesIn,
	passageTimelineOf,
	passageToLoad,
	passageUrlsIn,
	withoutDistant,
} from "./Passages.ts";
import { Pause, Reseek, Seek } from "./Player.ts";
import { readerIn } from "./Readers.ts";
import { RoomMessage } from "./RoomContract.ts";
import type { Room } from "./RoomContract.ts";
import { withoutPanels } from "./RoomPanels.ts";
import { searchBook } from "./RoomSearch.ts";
import { awake } from "./RoomSleep.ts";
import { SpeechApi, SpeechMissed } from "./SpeechApi.ts";
import { KEEPING, SpeechKeeping, SpeechPhase } from "./SpeechModel.ts";
import type { OpenText, Passages, RoomSpeech } from "./SpeechModel.ts";
import {
	andThen,
	announce,
	entryOf,
	goTo,
	hasListeningPlace,
	toast,
	turnTo,
} from "./Steps.ts";
import type { Order, Step } from "./Steps.ts";
import { isVisible } from "./Text.ts";
import {
	alignedOf,
	firstOn,
	indexOf,
	matchesTime,
	sectionOf,
	sentenceOf,
	startOf,
} from "./Timeline.ts";
import { TRACK, trackOf } from "./Tracks.ts";
import {
	hasRecording,
	isVoiceKept,
	isVoiceOpen,
	mayHaveSpeech,
	offersSpeech,
	voiceIn,
} from "./Voice.ts";
import { wakeLock } from "./WakeLock.ts";

const POLL = Duration.seconds(3);

const POLL_WAITING = Duration.seconds(1);

const SETTLE = Duration.millis(300);

const SPANS = 'span[id^="ps-"]';

const MOST_DROPS = 5;

const KEEPS_DROPPING = "the connection keeps dropping";

const NOT_MADE = "The narration could not be made.";

const NEEDS_CONNECTION =
	"Narration needs a connection. You can ask again when you are back online.";

const turned = (room: Room, change: Partial<RoomSpeech>): Room =>
	changeSpeech(room, { ...change, turn: room.speech.turn + 1 });

const ONE_TURN = { work: WorkId, turn: Schema.Int };

const answering = <R>(
	work: WorkId,
	turn: number,
	asked: Effect.Effect<SpeechStatus, SpeechMissed, R>
): Effect.Effect<RoomMessage, never, R> =>
	asked.pipe(
		Effect.match({
			onSuccess: (status) => RoomMessage.ReceivedSpeech({ work, turn, status }),
			onFailure: ({ reason, isRefused }) =>
				RoomMessage.MissedSpeech({ work, turn, reason, isRefused }),
		})
	);

export const CheckSpeech = Command.make(
	"CheckSpeech",
	{ args: ONE_TURN },
	({ work, turn }) =>
		Effect.gen(function* () {
			const api = yield* SpeechApi;

			return yield* answering(work, turn, api.status(work, Option.none()));
		})
);

const ONE_READER = { ...ONE_TURN, reader: Schema.Option(ReaderId) };

const ONE_LISTENER = { ...ONE_READER, from: Schema.Option(Sentence) };

type Change = Fiber.Fiber<SpeechStatus, SpeechMissed>;

const changes = new Map<string, Change>();

const NOTHING: SpeechStatus = {
	state: "none",
	done: 0,
	total: 0,
	version: null,
	reason: null,
};

const ensureStillReader = (
	reader: Option.Option<ReaderId>
): Effect.Effect<void, SpeechMissed> =>
	Option.match(reader, {
		onNone: () => Effect.succeed(false),
		onSome: isStillReader,
	}).pipe(
		Effect.filterOrFail(
			(isStill) => isStill,
			() =>
				new SpeechMissed({
					reason: "Prosody could not confirm who is signed in on this device.",
					isRefused: true,
				})
		),
		Effect.asVoid
	);

const answerOf = (before: Change): Effect.Effect<Option.Option<SpeechStatus>> =>
	Fiber.join(before).pipe(
		Effect.match({
			onSuccess: (status) =>
				status.state === "ready" ? Option.some(status) : Option.none(),
			onFailure: ({ isRefused }) =>
				isRefused ? Option.some(NOTHING) : Option.none(),
		})
	);

const changing = (
	reader: Option.Option<ReaderId>,
	work: WorkId,
	change: (
		answered: Option.Option<SpeechStatus>
	) => Effect.Effect<SpeechStatus, SpeechMissed>
): Effect.Effect<SpeechStatus, SpeechMissed> =>
	Effect.suspend(() => {
		const key = `${Option.getOrElse(reader, () => "")}/${work}`;
		const before = changes.get(key);

		const next =
			before === undefined
				? change(Option.none())
				: answerOf(before).pipe(
						Effect.tap(() => ensureStillReader(reader)),
						Effect.flatMap(change)
					);

		return Effect.forkDetach(next, { startImmediately: true }).pipe(
			Effect.tap((fiber) =>
				Effect.sync(() => {
					changes.set(key, fiber);
					fiber.addObserver(() => {
						if (changes.get(key) === fiber) {
							changes.delete(key);
						}
					});
				})
			)
		);
	}).pipe(Effect.uninterruptible, Effect.flatMap(Fiber.join));

export const AskSpeech = Command.make(
	"AskSpeech",
	{ args: ONE_LISTENER },
	({ work, turn, reader, from }) =>
		Effect.gen(function* () {
			const api = yield* SpeechApi;

			return yield* answering(
				work,
				turn,
				changing(reader, work, () => api.ask(work, reader, from))
			);
		})
);

const dropFrom = (reader: Option.Option<ReaderId>, work: WorkId) =>
	Option.match(reader, {
		onNone: () => Effect.void,
		onSome: (owner) => dropSpeech(owner, work).pipe(Effect.ignore),
	});

export const RemoveSpeech = Command.make(
	"RemoveSpeech",
	{ args: ONE_READER },
	({ work, turn, reader }) =>
		Effect.gen(function* () {
			const api = yield* SpeechApi;

			return yield* answering(
				work,
				turn,
				changing(
					reader,
					work,
					Option.match({
						onSome: Effect.succeed,
						onNone: () =>
							api
								.remove(work, reader)
								.pipe(Effect.tap(() => dropFrom(reader, work))),
					})
				)
			);
		})
);

export const DropKeptSpeech = Command.make(
	"DropKeptSpeech",
	{ args: { work: WorkId, reader: Schema.Option(ReaderId) } },
	({ work, reader }) => dropFrom(reader, work).pipe(Effect.as(Component.noop))
);

const isInView = (article: Element): ((span: Element) => boolean) => {
	const pager = pagerIn(document);

	return pager === undefined || !pager.pages.contains(article)
		? isVisible
		: (span) => pageOf(pager, span) === pageNow(pager);
};

const firstInView = (article: Element): string | undefined => {
	const pager = pagerIn(document);

	return pager === undefined || !pager.pages.contains(article)
		? [...article.querySelectorAll(SPANS)].find(isVisible)?.id
		: firstShownIn(pager);
};

export const seenInstead = (): Option.Option<string> => {
	if (!hasDocument()) {
		return Option.none();
	}

	const article = document.querySelector("article[data-sentence]");

	if (!(article instanceof HTMLElement)) {
		return Option.none();
	}

	const id = article.dataset.sentence ?? "";

	const marked = id === "" ? null : article.querySelector(`#${CSS.escape(id)}`);

	return marked !== null && isInView(article)(marked)
		? Option.none()
		: Option.fromUndefinedOr(firstInView(article));
};

const keptFor = (reader: Option.Option<ReaderId>, work: WorkId) =>
	Option.match(reader, {
		onNone: () => Effect.succeedNone,
		onSome: (owner) =>
			keptSpeechVersion(owner, work).pipe(
				Effect.map(Schema.decodeUnknownOption(SpeechVersion)),
				Effect.orElseSucceed(() => Option.none<SpeechVersion>())
			),
	});

const textFor = (
	work: WorkId,
	version: SpeechVersion,
	paths: ReadonlyArray<string>,
	reader: Option.Option<ReaderId>
) =>
	Effect.gen(function* () {
		const api = yield* SpeechApi;
		const keptVersion = yield* keptFor(reader, work);
		const fresh = api.text(work, paths);

		const text =
			Option.isSome(reader) && same(keptVersion, version)
				? yield* keptText(work, reader.value, paths).pipe(
						Effect.catch(() => fresh)
					)
				: yield* fresh;

		const isPartlyKept =
			Option.isSome(reader) &&
			!same(keptVersion, version) &&
			(yield* isSpeechBegun(reader.value, work, version));

		return { isPartlyKept, keptVersion, text };
	});

export const FetchSpeech = Command.make(
	"FetchSpeech",
	{
		args: {
			...ONE_TURN,
			version: SpeechVersion,
			paths: Schema.Array(Schema.String),
			reader: Schema.Option(ReaderId),
		},
	},
	({ work, turn, version, paths, reader }) =>
		Effect.gen(function* () {
			const api = yield* SpeechApi;

			const { isPartlyKept, keptVersion, text } = yield* textFor(
				work,
				version,
				paths,
				reader
			);

			const timeline = yield* api.timeline(work, version);

			return RoomMessage.FetchedSpeech({
				work,
				turn,
				version,
				text,
				timeline,
				keptVersion,
				isPartlyKept,
				seen: seenInstead(),
				isHidden: hasDocument() && document.hidden,
			});
		}).pipe(
			Effect.catchTag("SpeechMissed", ({ reason, isRefused }) =>
				Effect.succeed(
					RoomMessage.MissedSpeech({ work, turn, reason, isRefused })
				)
			)
		)
);

const checking = (room: Room): Step => {
	const next = turned(room, { phase: SpeechPhase.Checking() });

	return [
		next,
		[CheckSpeech.make({ work: next.work, turn: next.speech.turn })],
	];
};

const rechecking = (room: Room): Step => {
	const next = turned(room, { isCheckDue: false });

	return [
		next,
		[CheckSpeech.make({ work: next.work, turn: next.speech.turn })],
	];
};

const asking = (hub: HubShared, room: Room): Step => {
	const next = turned(room, {
		phase: SpeechPhase.Asking(),
		wantsPlay: true,
	});

	return [
		next,
		[
			AskSpeech.make({
				work: next.work,
				turn: next.speech.turn,
				reader: readerIn(hub),
				from: next.sentence,
			}),
			announce("Preparing narration. You can keep reading."),
		],
	];
};

const loadedIn = (room: Room): ReadonlyArray<string> =>
	Object.entries(room.sections).flatMap(([path, section]) =>
		Section.guards.Fetched(section) ? [path] : []
	);

const fetching = (hub: HubShared, room: Room, version: SpeechVersion): Step => {
	const next = turned(room, { phase: SpeechPhase.Fetching({ version }) });

	return [
		next,
		[
			FetchSpeech.make({
				work: next.work,
				turn: next.speech.turn,
				version,
				paths: loadedIn(next),
				reader: readerIn(hub),
			}),
		],
	];
};

const withdrawing = (room: Room, reader: Option.Option<ReaderId>): Step => {
	const next = turned(room, { phase: SpeechPhase.Cancelling() });

	return [
		next,
		[
			RemoveSpeech.make({
				work: next.work,
				turn: next.speech.turn,
				reader,
			}),
		],
	];
};

const failing = (room: Room, message: string, detail: string): Step => [
	changeSpeech(room, {
		phase: SpeechPhase.Failed({ message, detail }),
		wantsPlay: false,
	}),
	[announce(message)],
];

const withWish = (room: Room): Room => changeSpeech(room, { wantsPlay: true });

const LISTENING = new Set<RoomPanel>(["player", "speed", "sleep"]);

const unvoiced = (room: Room, phase: SpeechPhase): Step =>
	Book.match(room.book, {
		Open: ({ contents }): Step => {
			const isShut =
				room.returnToPlayerSheet ||
				Option.exists(room.openPanel, (panel) => LISTENING.has(panel));

			return [
				changeSpeech(
					{
						...awake(isShut ? withoutPanels(room) : room),
						book: Book.Open({
							contents: { ...contents, audio: null },
							timeline: [],
						}),
						time: 0,
						isPlaying: false,
						hasListened: false,
						isFollowing: true,
						audioStatus: "idle",
						audioEnded: false,
						scrubbingTime: Option.none(),
						pausedAt: Option.none(),
						landAt: "marked",
					},
					{
						phase,
						wantsPlay: false,
						isCheckDue: false,
						isAdvancing: false,
						cue: "none",
						keptVersion: Option.none(),
						isSourceKept: false,
						keeping: SpeechKeeping.Idle(),
					}
				),
				[Pause.make(), FocusPageIfLost.make()],
			];
		},
		Opening: (): Step => [room, []],
		Unmade: (): Step => [room, []],
		Failed: (): Step => [room, []],
	});

interface Resumed {
	readonly time: number;
	readonly hasListened: boolean;
}

const resumedAt = (
	room: Room,
	timeline: Timeline,
	sentence: Sentence
): Resumed => {
	const aligned = alignedOf(timeline);

	const kept = Option.getOrNull(room.kept);
	const time = kept?.sentence === sentence ? kept.time : null;

	return {
		time:
			time !== null && matchesTime(aligned, sentence, time)
				? time
				: (startOf(timeline, sentence) ?? aligned.at(-1)?.start ?? 0),
		hasListened: room.hasListened || time !== null,
	};
};

const voiced = (room: Room, voice: Heard): Step =>
	Book.match(room.book, {
		Open: (): Step => {
			const { timeline, play } = voice;
			const withVoice = withWhole(room, voice);

			return Option.match(room.sentence, {
				onNone: (): Step => {
					const time = alignedOf(timeline)[0]?.start ?? 0;

					return [
						{ ...withVoice, time },
						[Seek.make({ time, play }), FocusPageIfLost.make()],
					];
				},
				onSome: (sentence): Step => {
					const { time, hasListened } = resumedAt(room, timeline, sentence);

					if (play) {
						return andThen(
							goTo(withVoice, sentence, { play, time }),
							(next) => [next, [FocusPageIfLost.make()]]
						);
					}

					return [
						{
							...withVoice,
							time,
							restoredTime: Option.some(time),
							hasListened,
							isFollowing: room.isFollowing,
						},
						[Seek.make({ time, play }), FocusPageIfLost.make()],
					];
				},
			});
		},
		Opening: (): Step => [room, []],
		Unmade: (): Step => [room, []],
		Failed: (): Step => [room, []],
	});

const released = (room: Room, isAsked: boolean): Step => {
	const { phase, wantsPlay } = room.speech;

	if (!SpeechPhase.guards.Held(phase)) {
		return [room, []];
	}

	const { version, timeline } = phase;

	const [next, orders] = voiced(room, { version, timeline, play: isAsked });

	return isAsked || !wantsPlay
		? [next, orders]
		: [cued(next), [...orders, announce("Narration ready")]];
};

const seenAt = (room: Room, seen: Option.Option<string>): Room =>
	Book.match(room.book, {
		Open: ({ contents }) =>
			Option.match(seen, {
				onNone: () => room,
				onSome: (id) => ({
					...room,
					sentence: Option.some(
						sentenceOf(contents.sections[room.shown]?.path ?? "", id)
					),
				}),
			}),
		Opening: () => room,
		Unmade: () => room,
		Failed: () => room,
	});

const lodgedIn = (
	timeline: Timeline,
	sentence: Sentence,
	path: string
): Sentence =>
	timeline.some((entry) => entry.sentence === sentence)
		? sentence
		: (timeline.findLast(
				(entry) => sectionOf(entry.sentence) === sectionOf(sentence)
			)?.sentence ??
			firstOn(timeline, path) ??
			sentence);

const refreshed = (room: Room, text: OpenText, timeline: Timeline): Step =>
	Book.match(room.book, {
		Open: ({ contents: was }): Step => {
			const isCurrent =
				Equal.equals(was.sections, text.contents.sections) &&
				Object.entries(text.sections).every(([path, html]) => {
					const held = room.sections[path];

					return (
						held !== undefined &&
						Section.guards.Fetched(held) &&
						held.html === html
					);
				});

			if (isCurrent) {
				return [room, []];
			}

			const contents = { ...text.contents, audio: null };

			const sections = Object.fromEntries(
				Object.entries(text.sections).map(([path, html]) => [
					path,
					Section.Fetched({ html }),
				])
			);

			const movedTo = (index: number): number => {
				const at = indexOf(contents, was.sections[index]?.path ?? "");

				return at === -1
					? Math.max(0, Math.min(index, contents.sections.length - 1))
					: at;
			};

			const shown = movedTo(room.shown);

			return turnTo(
				{
					...room,
					book: Book.Open({ contents, timeline: [] }),
					sections,
					shown,
					sentence: Option.map(room.sentence, (sentence) =>
						lodgedIn(
							timeline,
							sentence,
							contents.sections[movedTo(indexOf(was, sectionOf(sentence)))]
								?.path ?? ""
						)
					),
					returnChapter: Option.map(room.returnChapter, movedTo),
					landAt: "marked",
					found: Option.none(),
					searchHits: searchBook(contents, sections, room.searchQuery),
				},
				shown
			);
		},
		Opening: (): Step => [room, []],
		Unmade: (): Step => [room, []],
		Failed: (): Step => [room, []],
	});

interface FetchedPassages {
	readonly version: SpeechVersion;
	readonly plan: SpeechPlan["passages"];
	readonly text: OpenText;
}

export const fetchedPlan = (
	room: Room,
	{ version, plan, text }: FetchedPassages
): Step => {
	const { phase } = room.speech;

	if (
		!SpeechPhase.guards.Making(phase) ||
		!Option.exists(phase.passages, (held) => held.version === version)
	) {
		return [room, []];
	}

	const everySentence: Timeline = plan.flatMap(({ sentences }) =>
		sentences.map((sentence) => ({ sentence, state: "unaligned" as const }))
	);

	return andThen(refreshed(room, text, everySentence), (current) => [
		changeSpeech(current, {
			phase: SpeechPhase.Making({
				...phase,
				passages: Option.map(phase.passages, (held) => ({ ...held, plan })),
			}),
		}),
		[],
	]);
};

interface Fetched {
	readonly turn: number;
	readonly version: SpeechVersion;
	readonly text: OpenText;
	readonly timeline: Timeline;
	readonly keptVersion: Option.Option<SpeechVersion>;
	readonly isPartlyKept: boolean;
	readonly seen: Option.Option<string>;
	readonly isHidden: boolean;
}

export const fetchedSpeech = (
	hub: HubShared,
	room: Room,
	fetched: Fetched
): Step => {
	const { phase, turn, wantsPlay } = room.speech;

	if (
		turn === fetched.turn &&
		SpeechPhase.guards.Underway(phase) &&
		phase.passages.version === fetched.version
	) {
		return [
			changeSpeech(room, {
				phase: SpeechPhase.Underway({
					...phase,
					whole: Option.some(fetched.timeline),
				}),
				keptVersion: fetched.keptVersion,
			}),
			[],
		];
	}

	if (
		turn !== fetched.turn ||
		!SpeechPhase.guards.Fetching(phase) ||
		phase.version !== fetched.version
	) {
		return [room, []];
	}

	const { version, timeline, keptVersion } = fetched;

	const resumes = fetched.isPartlyKept && hub.copies[room.work] !== undefined;

	if (alignedOf(timeline).length === 0) {
		return failing(room, NOT_MADE, "Its timeline has no spoken sentences.");
	}

	return andThen(refreshed(room, fetched.text, timeline), (current) => {
		const held = changeSpeech(current, {
			phase: SpeechPhase.Held({ version, timeline }),
			keptVersion,
			keeping: resumes ? KEEPING : current.speech.keeping,
		});

		if (!isSettled(held)) {
			return [held, []];
		}

		return released(
			wantsPlay && current === room ? seenAt(held, fetched.seen) : held,
			wantsPlay && !fetched.isHidden
		);
	});
};

const staleDrops = (hub: HubShared, room: Room): ReadonlyArray<Order> =>
	hub.copies[room.work] === undefined
		? []
		: [DropKeptSpeech.make({ work: room.work, reader: readerIn(hub) })];

const silenced = (hub: HubShared, room: Room): Step => {
	const { phase, wantsPlay } = room.speech;
	const drops = staleDrops(hub, room);

	if (isVoiceOpen(room)) {
		const isRemoving = SpeechPhase.guards.Voiced(phase) && phase.isRemoving;

		const notice = isRemoving
			? "Narration removed"
			: "This narration was removed. You can keep reading.";

		return andThen(unvoiced(room, SpeechPhase.Silent()), (next) => [
			next,
			[...drops, toast(notice)],
		]);
	}

	if (SpeechPhase.guards.Asking(phase)) {
		return failing(room, NOT_MADE, "The request was not accepted.");
	}

	if (wantsPlay && !SpeechPhase.guards.Making(phase)) {
		return asking(hub, room);
	}

	return [
		changeSpeech(room, {
			phase: SpeechPhase.Silent(),
			wantsPlay: false,
		}),
		SpeechPhase.guards.Cancelling(phase)
			? [...drops, announce("Narration cancelled")]
			: drops,
	];
};

const betweenVoices = (room: Room, phase: SpeechPhase): Step =>
	andThen(unvoiced(room, phase), (next) => [
		{
			...next,
			time: room.time,
			hasListened: room.hasListened,
			isFollowing: room.isFollowing,
		},
		[],
	]);

const passagesAfter = (
	room: Room,
	{ making }: SpeechStatus
): Option.Option<Passages> => {
	const held = passagesIn(room);

	return Option.match(Option.fromUndefinedOr(making), {
		onNone: () => held,
		onSome: ({ version, made }) =>
			Option.some(
				Option.match(
					Option.filter(held, (passages) => passages.version === version),
					{
						onNone: () => ({ version, made, plan: [], loaded: {} }),
						onSome: (passages) => ({ ...passages, made }),
					}
				)
			),
	});
};

const beingMade = (room: Room, status: SpeechStatus): Step => {
	const { phase } = room.speech;
	const { done, total } = status;
	const passages = passagesAfter(room, status);

	if (
		SpeechPhase.guards.Underway(phase) &&
		Option.exists(passages, ({ version }) => version === phase.passages.version)
	) {
		return [
			changeSpeech(room, {
				phase: SpeechPhase.Underway({
					...phase,
					done,
					total,
					passages: Option.getOrElse(passages, () => phase.passages),
				}),
			}),
			[],
		];
	}

	const making = SpeechPhase.Making({ done, total, passages });

	return isVoiceOpen(room)
		? betweenVoices(room, making)
		: [changeSpeech(room, { phase: making }), []];
};

const finishing = (hub: HubShared, room: Room): Step => {
	const { phase, turn } = room.speech;

	if (!SpeechPhase.guards.Underway(phase) || phase.isFinished) {
		return [room, []];
	}

	return [
		changeSpeech(room, {
			phase: SpeechPhase.Underway({ ...phase, isFinished: true }),
		}),
		[
			FetchSpeech.make({
				work: room.work,
				turn,
				version: phase.passages.version,
				paths: loadedIn(room),
				reader: readerIn(hub),
			}),
		],
	];
};

const readied = (
	hub: HubShared,
	room: Room,
	version: SpeechVersion | null
): Step => {
	const { phase } = room.speech;

	if (version === null) {
		return isVoiceOpen(room)
			? [room, []]
			: failing(room, NOT_MADE, "The finished narration has no version.");
	}

	if (SpeechPhase.guards.Underway(phase)) {
		return phase.passages.version === version
			? finishing(hub, room)
			: andThen(betweenVoices(room, SpeechPhase.Silent()), (next) =>
					fetching(hub, next, version)
				);
	}

	if (!SpeechPhase.guards.Voiced(phase)) {
		return fetching(hub, room, version);
	}

	if (phase.version !== version) {
		return andThen(betweenVoices(room, SpeechPhase.Silent()), (next) =>
			fetching(hub, next, version)
		);
	}

	return phase.isRemoving
		? [
				changeSpeech(room, {
					phase: SpeechPhase.Voiced({ version, isRemoving: false }),
				}),
				[toast("The narration could not be removed. You can try again.")],
			]
		: [room, []];
};

const gaveUp = (hub: HubShared, room: Room, reason: string): Step => {
	const { phase, wantsPlay } = room.speech;

	if (isUnderway(room)) {
		return andThen(betweenVoices(room, SpeechPhase.Silent()), (next) =>
			failing(next, NOT_MADE, reason)
		);
	}

	if (Option.isSome(voiceIn(room))) {
		return unvoiced(room, SpeechPhase.Silent());
	}

	if (SpeechPhase.guards.Checking(phase) && wantsPlay) {
		return asking(hub, room);
	}

	return SpeechPhase.guards.Asking(phase) || SpeechPhase.guards.Making(phase)
		? failing(room, NOT_MADE, reason)
		: [
				changeSpeech(room, {
					phase: SpeechPhase.Silent(),
					wantsPlay: false,
				}),
				[],
			];
};

const besideRecording = (
	hub: HubShared,
	room: Room,
	{ state }: SpeechStatus
): Step => {
	const { phase } = room.speech;

	const wasRemoving = SpeechPhase.guards.Spare(phase) && phase.isRemoving;

	if (state === "none" || state === "failed") {
		const drops = state === "none" ? staleDrops(hub, room) : [];
		const notices = wasRemoving ? [toast("Narration removed")] : [];

		return [
			changeSpeech(room, { phase: SpeechPhase.Silent() }),
			[...drops, ...notices],
		];
	}

	return [
		changeSpeech(room, {
			phase: SpeechPhase.Spare({
				isMaking: state !== "ready",
				isRemoving: false,
			}),
		}),
		wasRemoving
			? [toast("The narration could not be removed. You can try again.")]
			: [],
	];
};

const isUnsettling = (room: Room, status: SpeechStatus): boolean => {
	const { phase } = room.speech;

	return (
		room.isPlaying &&
		SpeechPhase.guards.Voiced(phase) &&
		!phase.isRemoving &&
		!(status.state === "ready" && status.version === phase.version)
	);
};

export const receivedSpeech = (
	hub: HubShared,
	room: Room,
	turn: number,
	status: SpeechStatus
): Step => {
	if (turn !== room.speech.turn) {
		return [room, []];
	}

	if (hasRecording(room)) {
		return besideRecording(hub, room, status);
	}

	if (!mayHaveSpeech(room)) {
		return [room, []];
	}

	if (isUnsettling(room, status)) {
		return [changeSpeech(room, { isCheckDue: true }), []];
	}

	return Match.value(status.state).pipe(
		Match.when("none", () => silenced(hub, room)),
		Match.when("queued", () => beingMade(room, status)),
		Match.when("running", () => beingMade(room, status)),
		Match.when("ready", () => readied(hub, room, status.version)),
		Match.when("failed", () => gaveUp(hub, room, status.reason ?? "")),
		Match.exhaustive
	);
};

export interface Missed {
	readonly turn: number;
	readonly reason: string;
	readonly isRefused: boolean;
}

export const missedSpeech = (
	room: Room,
	{ turn, reason, isRefused }: Missed
): Step => {
	if (turn !== room.speech.turn) {
		return [room, []];
	}

	const { wantsPlay } = room.speech;
	const failed = (): Step => failing(room, reason, "");
	const unchanged = (): Step => [room, []];

	return SpeechPhase.match(room.speech.phase, {
		Checking: (): Step =>
			wantsPlay
				? failed()
				: [
						changeSpeech(room, {
							phase: isRefused
								? SpeechPhase.Unavailable()
								: SpeechPhase.Unreachable(),
						}),
						[],
					],
		Asking: failed,
		Making: () => (isRefused ? failed() : unchanged()),
		Underway: (underwayNow): Step => [
			changeSpeech(room, {
				phase: SpeechPhase.Underway({ ...underwayNow, isFinished: false }),
			}),
			[],
		],
		Fetching: failed,
		Cancelling: () =>
			andThen(checking(room), (next) => [
				next,
				[toast(`The narration could not be cancelled. ${reason}`)],
			]),
		Voiced: ({ version, isRemoving }): Step =>
			isRemoving
				? [
						changeSpeech(room, {
							phase: SpeechPhase.Voiced({ version, isRemoving: false }),
						}),
						[toast(`The narration could not be removed. ${reason}`)],
					]
				: unchanged(),
		Spare: ({ isMaking, isRemoving }): Step =>
			isRemoving
				? [
						changeSpeech(room, {
							phase: SpeechPhase.Spare({ isMaking, isRemoving: false }),
						}),
						[toast(`The narration could not be removed. ${reason}`)],
					]
				: unchanged(),
		Unchecked: unchanged,
		Unreachable: unchanged,
		Unavailable: unchanged,
		Silent: unchanged,
		Held: unchanged,
		Failed: unchanged,
	});
};

export const listenAloud = (hub: HubShared, room: Room): Step => {
	if (!offersSpeech(room)) {
		return [room, []];
	}

	const waiting = (): Step => [withWish(room), []];

	const online = (step: () => Step) => (): Step =>
		hub.isOnline ? step() : [room, [toast(NEEDS_CONNECTION)]];

	return SpeechPhase.match(room.speech.phase, {
		Unchecked: waiting,
		Checking: waiting,
		Unreachable: online(() => checking(withWish(room))),
		Silent: online(() => asking(hub, room)),
		Failed: online(() => checking(withWish(room))),
		Asking: waiting,
		Making: waiting,
		Cancelling: waiting,
		Fetching: waiting,
		Held: (): Step =>
			isSettled(room) ? released(room, true) : [withWish(room), []],
		Underway: (): Step => [room, []],
		Voiced: (): Step => [room, []],
		Spare: (): Step => [room, []],
		Unavailable: (): Step => [room, []],
	});
};

export const hearHeld = (room: Room): Step =>
	room.knowsPlace
		? released({ ...room, returnChapter: Option.none() }, true)
		: [withWish(room), []];

const removingSpare = (hub: HubShared, room: Room, isMaking: boolean): Step => {
	const next = turned(room, {
		phase: SpeechPhase.Spare({ isMaking, isRemoving: true }),
	});

	return [
		next,
		[
			RemoveSpeech.make({
				work: next.work,
				turn: next.speech.turn,
				reader: readerIn(hub),
			}),
		],
	];
};

export const cancelSpeech = (hub: HubShared, room: Room): Step => {
	const { phase } = room.speech;

	if (SpeechPhase.guards.Spare(phase)) {
		return phase.isMaking && !phase.isRemoving
			? removingSpare(hub, room, true)
			: [room, []];
	}

	if (
		!SpeechPhase.guards.Asking(phase) &&
		!SpeechPhase.guards.Making(phase) &&
		!isUnderway(room)
	) {
		return [room, []];
	}

	return andThen(
		andThen(
			isUnderway(room) ? betweenVoices(room, SpeechPhase.Silent()) : [room, []],
			(next) =>
				withdrawing(changeSpeech(next, { wantsPlay: false }), readerIn(hub))
		),
		(next) => [next, [announce("Cancelling narration"), FocusPageIfLost.make()]]
	);
};

export const dismissSpeech = (room: Room): Step => [
	changeSpeech(room, {
		cue: "none",
		phase: SpeechPhase.guards.Failed(room.speech.phase)
			? SpeechPhase.Silent()
			: room.speech.phase,
	}),
	[FocusPageIfLost.make()],
];

export const removeSpeech = (hub: HubShared, room: Room): Step => {
	const { phase } = room.speech;

	if (SpeechPhase.guards.Spare(phase)) {
		return phase.isRemoving
			? [room, []]
			: removingSpare(hub, room, phase.isMaking);
	}

	return Option.match(voiceIn(room), {
		onNone: (): Step => [room, []],
		onSome: (version): Step => {
			const next = turned(room, {
				phase: SpeechPhase.Voiced({ version, isRemoving: true }),
				cue: "none",
				keeping: SpeechKeeping.Idle(),
			});

			return [
				next,
				[
					Pause.make(),
					RemoveSpeech.make({
						work: next.work,
						turn: next.speech.turn,
						reader: readerIn(hub),
					}),
				],
			];
		},
	});
};

export const isSpeechStarting = (room: Room): boolean =>
	isVoiceOpen(room) && room.speech.cue === "starting";

export const startHeldBack = (room: Room): Step => [
	changeSpeech(
		{ ...room, isPlaying: false, audioStatus: "idle" },
		{ cue: "ready" }
	),
	[announce("Narration ready. Press play to listen.")],
];

const keepVoice = (room: Room, isTextKept: boolean): Room =>
	Option.isNone(voiceIn(room)) || isVoiceKept(room)
		? room
		: changeSpeech(room, {
				keeping: isTextKept ? KEEPING : SpeechKeeping.AfterText(),
			});

export const keepAll = (hub: HubShared, room: Room): Step => {
	const isTextKept = hub.copies[room.work] !== undefined;
	const entry = Option.getOrUndefined(entryOf(hub, room.work));

	return [
		keepVoice(room, isTextKept),
		isTextKept && Option.isSome(voiceIn(room))
			? []
			: [
					HubRequest.RequestedCopy({
						work: room.work,
						title: entry?.title ?? "",
						author: entry?.author ?? "",
					}),
				],
	];
};

export const stopKeeping = (hub: HubShared, room: Room): Step => [
	changeSpeech(room, { keeping: SpeechKeeping.Idle() }),
	SpeechKeeping.guards.Keeping(room.speech.keeping)
		? [DropKeptSpeech.make({ work: room.work, reader: readerIn(hub) })]
		: [],
];

const whileKeeping = (
	room: Room,
	version: SpeechVersion,
	then: (held: number, drops: number) => Step
): Step =>
	SpeechKeeping.guards.Keeping(room.speech.keeping) &&
	same(voiceIn(room), version)
		? then(room.speech.keeping.held, room.speech.keeping.drops)
		: [room, []];

export const savedSpeech = (room: Room, version: SpeechVersion): Step =>
	whileKeeping(room, version, () => [
		changeSpeech(room, {
			keptVersion: Option.some(version),
			keeping: SpeechKeeping.Idle(),
		}),
		[announce("Narration kept on this device")],
	]);

export const interruptedSaveSpeech = (
	room: Room,
	version: SpeechVersion,
	held: number
): Step =>
	whileKeeping(room, version, (before, dropped) => {
		const drops = held > before ? 1 : dropped + 1;

		return [
			changeSpeech(room, {
				keeping:
					drops < MOST_DROPS
						? SpeechKeeping.Keeping({ held, drops })
						: SpeechKeeping.Failed({ reason: KEEPS_DROPPING }),
			}),
			[HubRequest.LostConnection()],
		];
	});

export const failedSaveSpeech = (
	room: Room,
	version: SpeechVersion,
	reason: string
): Step =>
	whileKeeping(room, version, () => [
		changeSpeech(room, { keeping: SpeechKeeping.Failed({ reason }) }),
		[],
	]);

export interface Tended {
	readonly was: HubShared;
	readonly hub: HubShared;
	readonly before: Room;
}

const isCopying = (hub: HubShared, work: string): boolean =>
	Option.exists(
		hub.copying,
		(copying) => copying.work === work && copying.problem === null
	);

const tendKeeping = ({ was, hub }: Tended, room: Room): Room => {
	const isTextKept = hub.copies[room.work] !== undefined;

	if (SpeechKeeping.guards.AfterText(room.speech.keeping)) {
		if (isTextKept) {
			return changeSpeech(room, { keeping: KEEPING });
		}

		return isCopying(was, room.work) && !isCopying(hub, room.work)
			? changeSpeech(room, { keeping: SpeechKeeping.Idle() })
			: room;
	}

	return was.copies[room.work] !== undefined && !isTextKept
		? changeSpeech(room, {
				keptVersion: Option.none(),
				keeping: SpeechKeeping.Idle(),
			})
		: room;
};

const tendSource = (room: Room): Step => {
	const isKept = isVoiceKept(room);

	return Option.isNone(voiceIn(room)) ||
		room.isPlaying ||
		room.speech.cue === "starting" ||
		room.speech.isSourceKept === isKept
		? [room, []]
		: [
				changeSpeech(room, { isSourceKept: isKept }),
				[Reseek.make({ time: room.time })],
			];
};

const tendCheck = ({ was, hub, before }: Tended, room: Room): Step => {
	const { phase } = room.speech;

	if (SpeechPhase.guards.Unchecked(phase)) {
		return checking(room);
	}

	const isBack =
		(!was.isOnline && hub.isOnline) ||
		(Option.isNone(readerIn(was)) && Option.isSome(readerIn(hub)));

	if (SpeechPhase.guards.Unreachable(phase)) {
		return isBack ? checking(room) : [room, []];
	}

	if (SpeechPhase.guards.Spare(phase)) {
		return isBack && !phase.isRemoving ? rechecking(room) : [room, []];
	}

	if (!SpeechPhase.guards.Voiced(phase) || phase.isRemoving) {
		return [room, []];
	}

	if (room.isPlaying) {
		return isBack && !room.speech.isCheckDue
			? [changeSpeech(room, { isCheckDue: true }), []]
			: [room, []];
	}

	const isBroken =
		room.audioStatus === "error" && before.audioStatus !== "error";

	return isBack || isBroken || (room.speech.isCheckDue && hub.isOnline)
		? rechecking(room)
		: [room, []];
};

const tendPassages = (before: Room, room: Room): Step => {
	const { phase, wantsPlay, cue } = room.speech;

	if (
		SpeechPhase.guards.Underway(phase) &&
		Option.isSome(phase.whole) &&
		!room.isPlaying &&
		cue !== "starting" &&
		Option.isNone(room.scrubbingTime)
	) {
		return voiced(room, {
			version: phase.passages.version,
			timeline: phase.whole.value,
			play: wantsPlay,
		});
	}

	if (
		SpeechPhase.guards.Underway(phase) &&
		trackOf(before.time) !== trackOf(room.time)
	) {
		const passages = withoutDistant(phase.passages, room.time, phase.track);

		return [
			changeSpeech(room, {
				phase: SpeechPhase.Underway({ ...phase, passages }),
			}),
			[],
		];
	}

	return underway(room, true);
};

const withoutStaleListening = (room: Room): Room =>
	room.hasListened &&
	mayHaveSpeech(room) &&
	Option.isNone(voiceIn(room)) &&
	!hasListeningPlace(room)
		? { ...room, hasListened: false }
		: room;

export const tendSpeech = (tended: Tended, room: Room): Step => {
	const { before, hub } = tended;

	if (!mayHaveSpeech(room) && !hasRecording(room)) {
		return [room, []];
	}

	const renewed =
		room.speech.turn < before.speech.turn
			? changeSpeech(room, { turn: before.speech.turn })
			: room;

	const quiet =
		renewed.isPlaying && renewed.speech.cue !== "none"
			? changeSpeech(renewed, { cue: "none" })
			: renewed;

	if (Option.isNone(readerIn(hub))) {
		return [quiet, []];
	}

	const checked = tendCheck(tended, tendKeeping(tended, quiet));

	const settled = andThen(checked, (next) =>
		isSettled(next) ? released(next, false) : [next, []]
	);

	const advanced = steered(
		andThen(settled, (next) => tendPassages(before, next))
	);

	return andThen(andThen(advanced, tendSource), (next) => {
		const kept = passageUrlsIn(next);

		return [
			withoutStaleListening(next),
			passageUrlsIn(before).every((url) => kept.includes(url))
				? []
				: [ReleasePassages.make({ kept })],
		];
	});
};

const progressOf = (
	work: WorkId,
	turn: number,
	from: Option.Option<Sentence>,
	isWaiting: boolean
): Stream.Stream<RoomMessage> =>
	Stream.fromEffect(
		Effect.sleep(Option.isSome(from) ? SETTLE : POLL).pipe(Effect.as(0))
	).pipe(
		Stream.concat(
			Stream.tick(isWaiting ? POLL_WAITING : POLL).pipe(Stream.drop(1))
		),
		Stream.mapEffect(() =>
			Effect.gen(function* () {
				const api = yield* SpeechApi;

				return yield* answering(work, turn, api.status(work, from));
			})
		)
	);

const planned = (
	reader: ReaderId,
	work: WorkId,
	version: SpeechVersion,
	paths: ReadonlyArray<string>
): Stream.Stream<RoomMessage> =>
	Stream.fromEffect(
		Effect.gen(function* () {
			const api = yield* SpeechApi;

			const [{ passages }, { text }] = yield* Effect.all(
				[
					api.plan(work, version),
					textFor(work, version, paths, Option.some(reader)),
				],
				{ concurrency: 2 }
			);

			return RoomMessage.FetchedPlan({ work, version, plan: passages, text });
		}).pipe(Effect.retry(TRY_AGAIN), Effect.orDie)
	);

const passageSubscriptions = (
	hub: HubShared,
	reader: ReaderId,
	room: Room
): ReadonlyArray<Subscription.Subscription<RoomMessage> | false> => {
	const { phase, wantsPlay } = room.speech;
	const passages = Option.getOrUndefined(passagesIn(room));

	const isFinished = SpeechPhase.guards.Underway(phase) && phase.isFinished;

	if (
		!hub.isOnline ||
		passages === undefined ||
		isFinished ||
		!(wantsPlay || isUnderway(room))
	) {
		return [];
	}

	const { version } = passages;

	if (passages.plan.length === 0) {
		return [
			Subscription.make("speechPlan", [room.work, version], () =>
				planned(reader, room.work, version, loadedIn(room))
			),
		];
	}

	const time = isUnderway(room)
		? room.time
		: Option.getOrUndefined(
				Option.flatMapNullishOr(room.sentence, (sentence) =>
					startOf(passageTimelineOf(passages), sentence)
				)
			);

	const passage = passageToLoad(passages, time ?? TRACK);

	return [
		passage !== undefined &&
			Subscription.make("speechPassage", [room.work, version, passage], () =>
				heardIn(room.work, version, passage)
			),
	];
};

const listeningFrom = (room: Room): Option.Option<Sentence> =>
	room.speech.wantsPlay || room.isPlaying
		? Option.map(room.sentence, (sentence) =>
				Option.match(passagesIn(room), {
					onNone: () => sentence,
					onSome: (passages) => firstSentenceAt(passages, sentence),
				})
			)
		: Option.none();

const keeps = (
	reader: ReaderId,
	work: WorkId,
	version: SpeechVersion
): Stream.Stream<RoomMessage> =>
	Stream.fromEffect(
		keepSpeech(reader, work, version).pipe(
			Effect.map(() => RoomMessage.SavedSpeech({ work, version })),
			Effect.catchTags({
				KeepInterrupted: ({ held }) =>
					Effect.succeed(
						RoomMessage.InterruptedSaveSpeech({ work, version, held })
					),
				SpeechKeepFailed: ({ reason }) =>
					Effect.succeed(
						RoomMessage.FailedSaveSpeech({ work, version, reason })
					),
			})
		)
	);

export const speechSubscriptions = (
	hub: HubShared,
	room: Room
): ReadonlyArray<Subscription.Subscription<RoomMessage> | false> => {
	const { phase, turn, keeping, wantsPlay } = room.speech;
	const reader = Option.getOrUndefined(readerIn(hub));

	if (reader === undefined) {
		return [];
	}

	const isKeeping =
		hub.isOnline &&
		SpeechPhase.guards.Voiced(phase) &&
		SpeechKeeping.guards.Keeping(keeping);

	const isMaking =
		SpeechPhase.guards.Making(phase) ||
		(SpeechPhase.guards.Underway(phase) && !phase.isFinished);

	const from = listeningFrom(room);

	return [
		hub.isOnline &&
			isMaking &&
			Subscription.make(
				"speechProgress",
				[room.work, turn, Option.getOrElse(from, () => ""), wantsPlay],
				() => progressOf(room.work, turn, from, wantsPlay)
			),
		...passageSubscriptions(hub, reader, room),
		isKeeping && Subscription.make("speechKeepWakeLock", wakeLock),
		isKeeping &&
			Subscription.make("speechKeep", [reader, room.work, phase.version], () =>
				keeps(reader, room.work, phase.version)
			),
	];
};
