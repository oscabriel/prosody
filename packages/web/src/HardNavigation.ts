import { Command } from "@effect/ui";
import { Context, Effect, Layer, Schema } from "effect";

export class HardNavigation extends Context.Service<
	HardNavigation,
	{
		readonly load: (href: string) => Effect.Effect<void>;
		readonly reload: Effect.Effect<void>;
	}
>()("prosody/HardNavigation", {
	make: Effect.sync(() => {
		const load = Effect.fn("HardNavigation.load")(function* (href: string) {
			yield* Effect.sync(() => {
				location.assign(href);
			});
		});

		const reload = Effect.sync(() => {
			location.reload();
		}).pipe(Effect.withSpan("HardNavigation.reload"));

		return { load, reload };
	}),
}) {
	static readonly layer = Layer.effect(this, this.make);
}

export class Load extends Command.Service<Load>()(
	"prosody/HardNavigation/Load",
	{
		args: { href: Schema.String },
	}
) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const navigation = yield* HardNavigation;

			return ({ href }) => navigation.load(href);
		})
	);
}

export class Reload extends Command.Service<Reload>()(
	"prosody/HardNavigation/Reload",
	{}
) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const navigation = yield* HardNavigation;

			return () => navigation.reload;
		})
	);
}

export const HardNavigationCommands = Layer.mergeAll(Load.layer, Reload.layer);
