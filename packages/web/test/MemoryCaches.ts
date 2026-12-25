const keyOfRequest = (request: RequestInfo | URL): string =>
	new URL(
		request instanceof Request ? request.url : String(request),
		"https://example.com"
	).href;

const tick = async () => {
	await Promise.resolve();
};

const makeMemoryCache = (entries: Map<string, Response>): Cache => ({
	add: async () => {
		await tick();
	},
	addAll: async () => {
		await tick();
	},
	delete: async (request) => {
		await tick();

		return entries.delete(keyOfRequest(request));
	},
	keys: async () => {
		await tick();

		return [...entries.keys()].map((url) => new Request(url));
	},
	match: async (request) => {
		await tick();

		return entries.get(keyOfRequest(request))?.clone();
	},
	matchAll: async () => {
		await tick();

		return [...entries.values()].map((response) => response.clone());
	},
	put: async (request, response) => {
		await tick();

		if (response.status === 206) {
			throw new TypeError("Partial response (status code 206) is unsupported");
		}

		entries.set(keyOfRequest(request), response);
	},
});

export const installMemoryCaches = () => {
	const stores = new Map<string, Map<string, Response>>();

	const storage: CacheStorage = {
		delete: async (name) => {
			await tick();

			return stores.delete(name);
		},
		has: async (name) => {
			await tick();

			return stores.has(name);
		},
		keys: async () => {
			await tick();

			return [...stores.keys()];
		},
		match: async (request, options) => {
			await tick();

			const { cacheName } = options ?? {};

			if (cacheName !== undefined) {
				return stores.get(cacheName)?.get(keyOfRequest(request))?.clone();
			}

			const key = keyOfRequest(request);
			let found: Response | undefined;

			for (const entries of stores.values()) {
				const hit = entries.get(key);

				if (hit !== undefined) {
					found = hit.clone();
					break;
				}
			}

			return found;
		},
		open: async (name) => {
			await tick();

			const existing = stores.get(name);

			if (existing !== undefined) {
				return makeMemoryCache(existing);
			}

			const created = new Map<string, Response>();

			stores.set(name, created);

			return makeMemoryCache(created);
		},
	};

	const previous = Object.getOwnPropertyDescriptor(globalThis, "caches");

	Object.defineProperty(globalThis, "caches", {
		value: storage,
		configurable: true,
		writable: true,
	});

	return {
		storage,
		restore: () => {
			if (previous === undefined) {
				Reflect.deleteProperty(globalThis, "caches");
			} else {
				Object.defineProperty(globalThis, "caches", previous);
			}
		},
	};
};
