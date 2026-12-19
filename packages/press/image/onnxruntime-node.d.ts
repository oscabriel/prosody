declare module "onnxruntime-node" {
	export class Tensor {
		constructor(
			type: "float32" | "int64",
			data: Float32Array | BigInt64Array,
			dims: ReadonlyArray<number>
		);
		readonly data: Float32Array | BigInt64Array;
	}

	export interface SessionOptions {
		readonly enableCpuMemArena: boolean;
		readonly executionProviders: ReadonlyArray<string>;
		readonly interOpNumThreads: number;
		readonly intraOpNumThreads: number;
	}

	export class InferenceSession {
		static create(
			path: string,
			options: SessionOptions
		): Promise<InferenceSession>;
		run(
			feeds: Readonly<Record<string, Tensor>>
		): Promise<Readonly<Record<string, Tensor>>>;
	}
}
