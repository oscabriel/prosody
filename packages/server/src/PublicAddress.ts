import { isIP } from "node:net";

interface Network {
	readonly base: bigint;
	readonly prefix: number;
}

const IPV4_BITS = 32;

const IPV6_BITS = 128;

const valueOf = (
	parts: ReadonlyArray<string>,
	radix: "" | "0x",
	step: bigint
): bigint => {
	let value = 0n;

	for (const part of parts) {
		value = value * step + BigInt(`${radix}${part}`);
	}

	return value;
};

const ipv4ValueOf = (address: string): bigint =>
	valueOf(address.split("."), "", 256n);

const groupsOf = (side: string): ReadonlyArray<string> =>
	side === ""
		? []
		: side.split(":").flatMap((group) => {
				if (!group.includes(".")) {
					return [group];
				}

				const embedded = ipv4ValueOf(group);

				return [
					(embedded / 65_536n).toString(16),
					(embedded % 65_536n).toString(16),
				];
			});

const ipv6ValueOf = (address: string): bigint => {
	const [head = "", tail] = address.split("::");
	const before = groupsOf(head);
	const after = groupsOf(tail ?? "");

	const zeros = Array.from(
		{ length: Math.max(0, 8 - before.length - after.length) },
		() => "0"
	);

	return valueOf([...before, ...zeros, ...after], "0x", 65_536n);
};

const networkOf =
	(valueIn: (address: string) => bigint) =>
	(cidr: string): Network => {
		const [address = "", prefix = ""] = cidr.split("/");

		return { base: valueIn(address), prefix: Number(prefix) };
	};

const within = (value: bigint, bits: number, network: Network): boolean => {
	const size = 2n ** BigInt(bits - network.prefix);

	return value / size === network.base / size;
};

const RESERVED_IPV4 = [
	"0.0.0.0/8",
	"10.0.0.0/8",
	"100.64.0.0/10",
	"127.0.0.0/8",
	"169.254.0.0/16",
	"172.16.0.0/12",
	"192.0.0.0/24",
	"192.0.2.0/24",
	"192.31.196.0/24",
	"192.52.193.0/24",
	"192.88.99.0/24",
	"192.168.0.0/16",
	"192.175.48.0/24",
	"198.18.0.0/15",
	"198.51.100.0/24",
	"203.0.113.0/24",
	"224.0.0.0/4",
	"240.0.0.0/4",
].map(networkOf(ipv4ValueOf));

const GLOBAL_IPV6 = networkOf(ipv6ValueOf)("2000::/3");

const RESERVED_IPV6 = [
	"2001::/23",
	"2001:db8::/32",
	"2002::/16",
	"2620:4f:8000::/48",
	"3fff::/20",
].map(networkOf(ipv6ValueOf));

export const isPublicAddress = (address: string): boolean => {
	if (address.includes("%")) {
		return false;
	}

	const family = isIP(address);

	if (family === 4) {
		const value = ipv4ValueOf(address);

		return !RESERVED_IPV4.some((network) => within(value, IPV4_BITS, network));
	}

	if (family === 6) {
		const value = ipv6ValueOf(address);

		return (
			within(value, IPV6_BITS, GLOBAL_IPV6) &&
			!RESERVED_IPV6.some((network) => within(value, IPV6_BITS, network))
		);
	}

	return false;
};
