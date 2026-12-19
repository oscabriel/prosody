FROM debian:trixie-slim

RUN apt-get update \
	&& apt-get install -y --no-install-recommends ffmpeg poppler-utils ca-certificates curl \
	&& rm -rf /var/lib/apt/lists/*

COPY --from=oven/bun:1 /usr/local/bin/bun /usr/local/bin/bun

ARG HF=https://huggingface.co
RUN set -e; \
	get() { mkdir -p "/models/$1/$(dirname "$3")"; curl -fsSL -o "/models/$1/$3" "$HF/$1/resolve/$2/$3"; }; \
	p=onnx-community/parakeet-ctc-0.6b-ONNX; r=7df2cab7aed886b8b7f80d68a8214007e4847601; \
	for f in config.json preprocessor_config.json tokenizer.json tokenizer_config.json \
		onnx/model_int8.onnx onnx/model_int8.onnx_data; do get "$p" "$r" "$f"; done; \
	w=onnx-community/whisper-base.en; r=51eefc0af78b103839eda9e7e4f4186acc6517fe; \
	for f in config.json generation_config.json preprocessor_config.json tokenizer.json tokenizer_config.json \
		onnx/encoder_model.onnx onnx/decoder_model_merged.onnx; do get "$w" "$r" "$f"; done

RUN apt-get update \
	&& apt-get install -y --no-install-recommends espeak-ng=1.52.0+dfsg-5 \
	&& rm -rf /var/lib/apt/lists/*

RUN set -e; \
	k=onnx-community/Kokoro-82M-v1.0-ONNX; r=1939ad2a8e416c0acfeecc08a694d14ef25f2231; \
	for f in tokenizer.json voices/af_heart.bin onnx/model.onnx; do \
		mkdir -p "/models/$k/$(dirname "$f")"; \
		curl -fsSL -o "/models/$k/$f" "$HF/$k/resolve/$r/$f"; done; \
	cd "/models/$k"; \
	printf '%s  %s\n' \
		8fbea51ea711f2af382e88c833d9e288c6dc82ce5e98421ea61c058ce21a34cb onnx/model.onnx \
		d583ccff3cdca2f7fae535cb998ac07e9fcb90f09737b9a41fa2734ec44a8f0b voices/af_heart.bin \
		77a02c8e164413299b4b4c403b14f8e0e1c1b727db4d46a09d6327b861060a34 tokenizer.json \
		| sha256sum -c -

ARG PRESS_UID=1000
RUN useradd --uid "$PRESS_UID" --create-home press && install -d -o press /app
USER press

WORKDIR /app
RUN bun add @huggingface/transformers@4.3.2 onnxruntime-node@1.30.0

COPY --chown=press voice.ts /app/voice/voice.ts
ENV PROSODY_SPEECH_MODEL=/models/onnx-community/Kokoro-82M-v1.0-ONNX \
	PROSODY_SPEECH_VOICE=/app/voice/voice.ts
