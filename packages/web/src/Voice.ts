import type { Contents } from "@prosody/domain/Reading/Copy";
import { SPEECH_AUDIO, SpeechWorkId } from "@prosody/domain/Reading/Speech";
import type { SpeechVersion } from "@prosody/domain/Reading/Speech";
import { Option, Schema } from "effect";

import { Book } from "./Model.ts";
import { speechFileUrl } from "./OnDevice.ts";
import { isUnderway, passageUrlIn } from "./Passages.ts";
import type { Room } from "./RoomContract.ts";
import { SpeechPhase } from "./SpeechModel.ts";

const isSpeakable = Schema.is(SpeechWorkId);

export const voiceIn = (room: Room): Option.Option<SpeechVersion> =>
	SpeechPhase.guards.Voiced(room.speech.phase)
		? Option.some(room.speech.phase.version)
		: Option.none();

export const isVoiceOpen = (room: Room): boolean =>
	Option.isSome(voiceIn(room)) || isUnderway(room);

const isPlainText = (contents: Contents): boolean =>
	contents.audio === null &&
	contents.sections.length > 0 &&
	contents.pictures.length === 0;

export const mayHaveSpeech = (room: Room): boolean =>
	isSpeakable(room.work) &&
	Book.match(room.book, {
		Open: ({ contents }) => isPlainText(contents) || isVoiceOpen(room),
		Opening: () => false,
		Unmade: () => false,
		Failed: () => false,
	});

export const hasRecording = (room: Room): boolean =>
	isSpeakable(room.work) &&
	!isVoiceOpen(room) &&
	Book.match(room.book, {
		Open: ({ contents }) =>
			contents.audio !== null &&
			contents.sections.length > 0 &&
			contents.pictures.length === 0,
		Opening: () => false,
		Unmade: () => false,
		Failed: () => false,
	});

export const offersSpeech = (room: Room): boolean =>
	mayHaveSpeech(room) &&
	!isVoiceOpen(room) &&
	!SpeechPhase.guards.Unavailable(room.speech.phase);

export const hasSpeechCue = (room: Room): boolean =>
	isVoiceOpen(room) &&
	room.speech.cue === "ready" &&
	Option.isNone(room.returnChapter);

export const isVoiceKept = (room: Room): boolean =>
	Option.exists(voiceIn(room), (version) =>
		Option.exists(room.speech.keptVersion, (kept) => kept === version)
	);

export const voiceUrlIn = (room: Room): Option.Option<string> =>
	isUnderway(room)
		? Option.some(passageUrlIn(room) ?? "")
		: Option.map(
				voiceIn(room),
				(version) =>
					`${speechFileUrl(room.work, version, SPEECH_AUDIO)}${room.speech.isSourceKept ? "?kept" : ""}`
			);
