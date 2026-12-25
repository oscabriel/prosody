import { describe, expect, it } from "@effect/vitest";

import { isPage } from "../src/Page.ts";

describe("the web app's paths", () => {
	it("are the shelf, every reading room, the desk, and the built files", () => {
		expect(isPage("/")).toBeTruthy();
		expect(isPage("/desk")).toBeTruthy();
		expect(isPage("/read/w-1c7eeddd853b")).toBeTruthy();
		expect(isPage("/read/anything/at/all")).toBeTruthy();
		expect(isPage("/assets/index-Cja7xpds.js")).toBeTruthy();
	});

	it("include where another app's share arrives", () => {
		expect(isPage("/add")).toBeTruthy();
		expect(isPage("/add/more")).toBeFalsy();
	});

	it("are the authors' pages under the desk", () => {
		expect(isPage("/desk/author")).toBeTruthy();
		expect(isPage("/desk/author/hc-123")).toBeTruthy();
		expect(isPage("/desk/author/hc-123/books")).toBeFalsy();
		expect(isPage("/desk/authors")).toBeFalsy();
		expect(isPage("/desk/anything")).toBeFalsy();
	});

	it("are the account, sign-in, setup and invite pages", () => {
		expect(isPage("/account")).toBeTruthy();
		expect(isPage("/login")).toBeTruthy();
		expect(isPage("/setup")).toBeTruthy();
		expect(isPage("/invite/Zm9vYmFyLWludml0ZQ")).toBeTruthy();
	});

	it("are the service worker, the web manifest and the icons", () => {
		expect(isPage("/worker.js")).toBeTruthy();
		expect(isPage("/manifest.webmanifest")).toBeTruthy();
		expect(isPage("/icon-512.png")).toBeTruthy();
	});

	it("leave the Api's own paths alone", () => {
		expect(isPage("/Shelf/main")).toBeFalsy();
		expect(isPage("/openapi.json")).toBeFalsy();
		expect(isPage("/reading")).toBeFalsy();
		expect(isPage("/assets/fonts/x.woff2")).toBeFalsy();
		expect(isPage("/copies/w-1c7eeddd853b/timeline.json")).toBeFalsy();
	});

	it("leave the Api's own paths alone that look like the desk's", () => {
		expect(isPage("/desks")).toBeFalsy();
		expect(isPage("/Wanted/main")).toBeFalsy();
	});

	it("leave the sign-in routes to the Api", () => {
		expect(isPage("/auth/me")).toBeFalsy();
		expect(isPage("/invite")).toBeFalsy();
		expect(isPage("/invite/a/b")).toBeFalsy();
		expect(isPage("/login/again")).toBeFalsy();
		expect(isPage("/setups")).toBeFalsy();
	});
});
