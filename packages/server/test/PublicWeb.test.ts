import { once } from "node:events";
import { createServer } from "node:http";
import type { IncomingHttpHeaders, RequestListener } from "node:http";
import { gzipSync } from "node:zlib";

import { assert, describe, it } from "@effect/vitest";
import { Context, Effect, Layer, Option, Schema } from "effect";

import { isPublicAddress } from "../src/PublicAddress.ts";
import { isPublicLink, webUrlOf } from "../src/PublicLink.ts";
import { PublicWeb } from "../src/PublicWeb.ts";
import {
	ConnectionFailed,
	HostNames,
	WebTransport,
	WebTransportTarget,
} from "../src/WebTransport.ts";
import type { WebAnswer, WebRequest } from "../src/WebTransport.ts";
import { bytesOf } from "./ArticleFixtures.ts";

const PUBLIC = "93.184.216.34";

const PUBLIC_IPV6 = "2606:2800:220:1:248:1893:25c8:1946";

const answer = (parts: Partial<WebAnswer>): WebAnswer => ({
	status: 200,
	location: undefined,
	contentType: "text/html",
	body: bytesOf("ok"),
	...parts,
});

const webOver = (options: {
	readonly names: Readonly<Record<string, ReadonlyArray<string>>>;
	readonly pages: Readonly<Record<string, WebAnswer>>;
	readonly dead?: ReadonlyArray<string>;
}) => {
	const asked: Array<string> = [];
	const resolved: Array<string> = [];

	const layer = PublicWeb.layer.pipe(
		Layer.provide([
			Layer.succeed(
				HostNames,
				HostNames.of({
					addressesOf: (hostname) =>
						Effect.sync(() => {
							resolved.push(hostname);

							return options.names[hostname] ?? [];
						}),
				})
			),
			Layer.succeed(
				WebTransport,
				WebTransport.of({
					exchange: ({ url, address }: WebRequest) => {
						asked.push(`${address} ${url.href}`);

						const page = options.pages[url.href];

						return page === undefined ||
							options.dead?.includes(address) === true
							? Effect.fail(new ConnectionFailed({ cause: "no route" }))
							: Effect.succeed(page);
					},
				})
			),
		])
	);

	const get = (link: string) =>
		Layer.build(layer).pipe(
			Effect.flatMap((services) =>
				Context.get(services, PublicWeb).get({
					url: new URL(link),
					accept: "text/html",
					maxBytes: 1000,
				})
			)
		);

	return { asked, resolved, get };
};

describe("public addresses", () => {
	it("accepts ordinary public addresses", () => {
		for (const address of [PUBLIC, "8.8.8.8", "172.32.0.1", PUBLIC_IPV6]) {
			assert.isTrue(isPublicAddress(address), address);
		}
	});

	it("rejects local, private, reserved, mapped and tunnelled addresses", () => {
		for (const address of [
			"0.0.0.0",
			"10.1.2.3",
			"100.64.0.1",
			"100.127.255.254",
			"127.0.0.1",
			"169.254.169.254",
			"172.16.0.1",
			"172.31.255.255",
			"192.0.0.8",
			"192.0.2.1",
			"192.168.1.1",
			"198.18.0.1",
			"203.0.113.9",
			"224.0.0.1",
			"255.255.255.255",
			"::",
			"::1",
			"::ffff:93.184.216.34",
			"::ffff:7f00:1",
			"::127.0.0.1",
			"64:ff9b::7f00:1",
			"100::1",
			"2001::1",
			"2001:db8::1",
			"2002:7f00:1::",
			"fc00::1",
			"fd12:3456::1",
			"fe80::1",
			"fe80::1%eth0",
			"ff02::1",
			"",
			"example.com",
		]) {
			assert.isFalse(isPublicAddress(address), address);
		}
	});
});

const isAccepted = (link: string) =>
	Option.exists(webUrlOf(link), isPublicLink);

describe("public links", () => {
	it("accepts web addresses on the standard ports and drops the fragment", () => {
		assert.isTrue(isAccepted("https://example.com/a?b=c"));
		assert.isTrue(isAccepted("http://news.example.com:80/a"));
		assert.strictEqual(
			Option.getOrUndefined(webUrlOf(" https://example.com/a#part "))?.href,
			"https://example.com/a"
		);
	});

	it("refuses other schemes, ports, credentials, bare names and numeric hosts", () => {
		for (const link of [
			"file:///etc/passwd",
			"ftp://example.com/a",
			"data:text/html,hello",
			"https://user:secret@example.com/",
			"https://example.com:8443/",
			"http://example.com:22/",
			"http://localhost/",
			"http://press/",
			"http://press.internal/",
			"http://printer.local/",
			"http://127.0.0.1/",
			"http://2130706433/",
			"http://0x7f.1/",
			"http://93.184.216.34/",
			"http://[::1]/",
			"example.com/a",
			"",
			`https://example.com/${"a".repeat(3000)}`,
		]) {
			assert.isFalse(isAccepted(link), link);
		}
	});
});

describe("fetching from the public web", () => {
	it.effect("connects to the address it checked, trying IPv4 first", () =>
		Effect.gen(function* () {
			const web = webOver({
				names: { "example.com": [PUBLIC_IPV6, PUBLIC] },
				pages: { "https://example.com/a": answer({}) },
				dead: [PUBLIC],
			});

			const found = yield* web.get("https://example.com/a");

			assert.strictEqual(found.url.href, "https://example.com/a");
			assert.deepStrictEqual(web.asked, [
				`${PUBLIC} https://example.com/a`,
				`${PUBLIC_IPV6} https://example.com/a`,
			]);
			assert.deepStrictEqual(web.resolved, ["example.com"]);
		})
	);

	it.effect("refuses a name with any private address before connecting", () =>
		Effect.gen(function* () {
			for (const hidden of ["10.0.0.5", "::1", "::ffff:10.0.0.5"]) {
				const web = webOver({
					names: { "example.com": [PUBLIC, hidden] },
					pages: { "https://example.com/a": answer({}) },
				});

				const failed = yield* Effect.flip(web.get("https://example.com/a"));

				assert.strictEqual(failed._tag, "LinkRefused");
				assert.deepStrictEqual(web.asked, []);
			}
		})
	);

	it.effect("checks every redirect destination again", () =>
		Effect.gen(function* () {
			const web = webOver({
				names: {
					"example.com": [PUBLIC],
					"www.example.com": [PUBLIC],
					"rebound.example.net": ["169.254.169.254"],
				},
				pages: {
					"https://example.com/ok": answer({
						status: 301,
						location: "//www.example.com/final",
					}),
					"https://www.example.com/final": answer({}),
					"https://example.com/name": answer({
						status: 302,
						location: "https://rebound.example.net/latest/meta-data",
					}),
					"https://example.com/address": answer({
						status: 302,
						location: "http://127.0.0.1:3000/press",
					}),
					"https://example.com/port": answer({
						status: 302,
						location: "https://www.example.com:8443/",
					}),
					"https://example.com/plain": answer({
						status: 302,
						location: "http://www.example.com/final",
					}),
					"https://example.com/loop": answer({
						status: 302,
						location: "/loop",
					}),
				},
			});

			const final = yield* web.get("https://example.com/ok");

			assert.strictEqual(final.url.href, "https://www.example.com/final");

			for (const path of ["name", "address", "port", "plain", "loop"]) {
				const failed = yield* Effect.flip(
					web.get(`https://example.com/${path}`)
				);

				assert.strictEqual(failed._tag, "LinkRefused", path);
			}

			assert.isFalse(web.asked.some((line) => line.startsWith("169.254")));
			assert.isFalse(web.asked.some((line) => line.startsWith("127.")));
			assert.strictEqual(
				web.asked.filter((line) => line.endsWith("/loop")).length,
				6
			);
		})
	);

	it.effect("reports an unhappy status and a name nobody answers for", () =>
		Effect.gen(function* () {
			const web = webOver({
				names: { "example.com": [PUBLIC] },
				pages: { "https://example.com/gone": answer({ status: 410 }) },
			});

			const gone = yield* Effect.flip(web.get("https://example.com/gone"));
			const unknown = yield* Effect.flip(web.get("https://nobody.example/"));

			assert.strictEqual(gone._tag, "LinkAnswered");
			assert.strictEqual(unknown._tag, "LinkUnreachable");
		})
	);
});

const standIn = (listener: RequestListener) =>
	Effect.acquireRelease(
		Effect.promise(async () => {
			const server = createServer(listener);

			server.listen(0, "127.0.0.1");
			await once(server, "listening");

			return server;
		}),
		(server) =>
			Effect.sync(() => {
				server.closeAllConnections();
				server.close();
			})
	).pipe(
		Effect.map(
			(server) =>
				Schema.decodeUnknownSync(Schema.Struct({ port: Schema.Int }))(
					server.address()
				).port
		)
	);

const exchangeWith = (port: number, path: string) =>
	Layer.build(
		WebTransport.layer.pipe(
			Layer.provide(
				Layer.succeed(WebTransportTarget, {
					httpPort: port,
					httpsPort: port,
					authorities: undefined,
				})
			)
		)
	).pipe(
		Effect.flatMap((services) =>
			Context.get(services, WebTransport).exchange({
				url: new URL(`http://example.com${path}`),
				address: "127.0.0.1",
				accept: "text/html",
				maxBytes: 5000,
			})
		)
	);

describe("the web transport", () => {
	it.effect(
		"sends the original host to the pinned address without cookies or a referrer",
		() =>
			Effect.gen(function* () {
				const seen: Array<IncomingHttpHeaders> = [];
				const paths: Array<string | undefined> = [];

				const port = yield* standIn((request, response) => {
					seen.push(request.headers);
					paths.push(request.url);
					response.setHeader("set-cookie", "tracker=1");
					response.setHeader("content-type", "text/html");
					response.end("hello");
				});

				yield* exchangeWith(port, "/a?token=1");

				const found = yield* exchangeWith(port, "/a?token=1");

				assert.strictEqual(new TextDecoder().decode(found.body), "hello");
				assert.strictEqual(seen[1]?.host, "example.com");
				assert.strictEqual(paths[1], "/a?token=1");
				assert.isUndefined(seen[1]?.cookie);
				assert.isUndefined(seen[1]?.referer);
				assert.isUndefined(seen[1]?.authorization);
			})
	);

	it.effect("returns redirects without following them", () =>
		Effect.gen(function* () {
			const port = yield* standIn((_request, response) => {
				response.writeHead(302, { location: "http://127.0.0.1:1/" });
				response.end("moved");
			});

			const found = yield* exchangeWith(port, "/");

			assert.strictEqual(found.status, 302);
			assert.strictEqual(found.location, "http://127.0.0.1:1/");
			assert.strictEqual(found.body.byteLength, 0);
		})
	);

	it.effect("stops at the byte limit, declared, streamed or compressed", () =>
		Effect.gen(function* () {
			const port = yield* standIn((request, response) => {
				if (request.url === "/declared") {
					response.writeHead(200, { "content-length": "9000" });
					response.write("a");
				} else if (request.url === "/streamed") {
					response.write("a".repeat(4000));
					response.end("a".repeat(4000));
				} else {
					response.writeHead(200, { "content-encoding": "gzip" });
					response.end(gzipSync("a".repeat(100_000)));
				}
			});

			for (const path of ["/declared", "/streamed", "/compressed"]) {
				const failed = yield* Effect.flip(exchangeWith(port, path));

				assert.strictEqual(failed._tag, "AnswerTooLarge", path);
			}
		})
	);

	it.effect("unpacks gzip and rejects an answer cut short", () =>
		Effect.gen(function* () {
			const port = yield* standIn((request, response) => {
				if (request.url === "/packed") {
					response.writeHead(200, { "content-encoding": "gzip" });
					response.end(gzipSync("hello"));
				} else {
					response.writeHead(200, { "content-length": "100" });
					response.write("half");
					setImmediate(() => {
						response.destroy();
					});
				}
			});

			const packed = yield* exchangeWith(port, "/packed");
			const cut = yield* Effect.flip(exchangeWith(port, "/cut"));

			assert.strictEqual(new TextDecoder().decode(packed.body), "hello");
			assert.strictEqual(cut._tag, "ConnectionFailed");
		})
	);
});
