import { Schema } from "effect";

import { WorkId } from "../Library/Work.id.ts";
import { ReaderId } from "../Reader.id.ts";
import { ReadingId } from "../Reading/Reading.id.ts";

export const PersonalWorkId = Schema.String.check(
	Schema.isPattern(/^w-p[0-9a-f]{12}$/u)
).pipe(Schema.brand("PersonalWorkId"));

export type PersonalWorkId = typeof PersonalWorkId.Type;

export const isPersonalWork = (work: string): boolean =>
	Schema.is(PersonalWorkId)(work);

export const workIdOfPersonal = (work: PersonalWorkId): WorkId =>
	WorkId.make(work);

export const ImportId = Schema.String.check(
	Schema.isPattern(/^u-[a-z0-9]+:w-p[0-9a-f]{12}$/u)
).pipe(Schema.brand("ImportId"));

export type ImportId = typeof ImportId.Type;

export const importOf = (reader: ReaderId, work: PersonalWorkId): ImportId =>
	ImportId.make(`${reader}:${work}`);

export const readerOfImport = (id: ImportId): ReaderId =>
	ReaderId.make(id.slice(0, id.indexOf(":")));

export const workOfImport = (id: ImportId): PersonalWorkId =>
	PersonalWorkId.make(id.slice(id.indexOf(":") + 1));

export const readingOfImport = (id: ImportId): ReadingId => ReadingId.make(id);

export const ImportFormat = Schema.Literals([
	"text",
	"markdown",
	"html",
	"pdf",
]);

export type ImportFormat = typeof ImportFormat.Type;

export const ImportKind = Schema.Literals([
	"note",
	"article",
	"post",
	"document",
]);

export type ImportKind = typeof ImportKind.Type;

export const ImportStatus = Schema.Literals([
	"none",
	"importing",
	"ready",
	"failed",
	"removed",
]);

export type ImportStatus = typeof ImportStatus.Type;
