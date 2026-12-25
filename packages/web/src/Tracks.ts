export const TRACK = 1_000_000;

export const trackOf = (time: number): number => Math.floor(time / TRACK);

export const withinTrack = (time: number): number =>
	time - trackOf(time) * TRACK;

export const timeOn = (track: number, within: number): number =>
	track * TRACK + within;
