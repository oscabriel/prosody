import * as Domain from "@alchemy.run/domain";

import { Forbidden, Session } from "../Session.middleware.ts";
import { NotDownloading } from "./AbandonGrab.command.ts";
import { GrabId } from "./Grab.id.ts";

export class GrabResumed extends Domain.Event("GrabResumed", {}) {}

export class ResumeGrab extends Domain.Command("ResumeGrab", {
	input: { grab: GrabId },
	middleware: [Session],
	events: [GrabResumed],
	rejects: [NotDownloading, Forbidden],
}) {}
