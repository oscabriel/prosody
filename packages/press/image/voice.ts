import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { constants, setPriority } from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";

import { InferenceSession, Tensor } from "onnxruntime-node";

const [model = "", voice = "", threads = "1"] = process.argv.slice(2);

const STYLE = 256;

setPriority(constants.priority.PRIORITY_LOW);

const styles = new Float32Array(
	Uint8Array.from(await readFile(path.join(model, "voices", `${voice}.bin`)))
		.buffer
);

const session = await InferenceSession.create(
	path.join(model, "onnx", "model.onnx"),
	{
		enableCpuMemArena: false,
		executionProviders: ["cpu"],
		interOpNumThreads: 1,
		intraOpNumThreads: Number(threads),
	}
);

const speak = async (tokens: ReadonlyArray<string>): Promise<Float32Array> => {
	const at = Math.min(tokens.length, styles.length / STYLE - 1) * STYLE;
	const ids = BigInt64Array.from(["0", ...tokens, "0"], BigInt);

	const { waveform } = await session.run({
		input_ids: new Tensor("int64", ids, [1, ids.length]),
		style: new Tensor("float32", styles.slice(at, at + STYLE), [1, STYLE]),
		speed: new Tensor("float32", Float32Array.of(1), [1]),
	});

	if (!(waveform?.data instanceof Float32Array)) {
		throw new TypeError("the voice returned no float waveform");
	}

	return waveform.data;
};

const write = async (bytes: Uint8Array): Promise<void> => {
	if (!process.stdout.write(bytes)) {
		await once(process.stdout, "drain");
	}
};

for await (const line of createInterface({ input: process.stdin })) {
	const samples = await speak(line.split(" "));

	await write(new Uint8Array(Uint32Array.of(samples.length).buffer));
	await write(
		new Uint8Array(samples.buffer, samples.byteOffset, samples.byteLength)
	);
}
