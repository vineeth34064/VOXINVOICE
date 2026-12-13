"""CPU inference for the SraVaani-1.0 int8 encoder and TDT decoder."""

import sys

import numpy as np
import onnxruntime as ort


def mel_filters():
    step = 200 / 3
    log_step = np.log(6.4) / 27
    mel = np.linspace(0, 15 + np.log(8) / log_step, 130)
    hz = np.where(mel < 15, step * mel, 1000 * np.exp((mel - 15) * log_step))
    slopes = hz[:, None] - np.linspace(0, 8000, 257)[None, :]
    widths = np.diff(hz)
    triangles = np.maximum(0, np.minimum(-slopes[:-2] / widths[:-1, None], slopes[2:] / widths[1:, None]))
    return (triangles * (2 / (hz[2:] - hz[:-2]))[:, None]).astype(np.float32)


class SraVaani:
    def __init__(self, directory):
        sys.path.append(str(directory / 'runtime'))
        import sentencepiece

        options = ort.SessionOptions()
        options.intra_op_num_threads = 2
        options.inter_op_num_threads = 1
        self.encoder = ort.InferenceSession(directory / 'encoder.onnx', options, providers=['CPUExecutionProvider'])
        self.decoder = ort.InferenceSession(directory / 'decoder_joint.onnx', options, providers=['CPUExecutionProvider'])
        self.tokenizer = sentencepiece.SentencePieceProcessor(model_file=str(directory / 'tokenizer.model'))
        self.blank = self.tokenizer.get_piece_size()
        self.filters = mel_filters()
        self.window = np.pad(np.hanning(401)[:-1], 56).astype(np.float32)

    def transcribe(self, audio):
        frames = len(audio) // 160
        if frames < 2 or not np.any(audio):
            return ''
        emphasis = np.concatenate((audio[:1], audio[1:] - 0.97 * audio[:-1]))
        windows = np.lib.stride_tricks.sliding_window_view(np.pad(emphasis, 256), 512)[::160][:frames]
        power = np.abs(np.fft.rfft(windows * self.window, axis=1)) ** 2
        log_mel = np.log(self.filters @ power.T + 2 ** -24)
        normalized = (log_mel - log_mel.mean(axis=1, keepdims=True)) / (log_mel.std(axis=1, ddof=1, keepdims=True) + 1e-5)
        encoded, lengths = self.encoder.run(None, {
            'feats': np.ascontiguousarray(normalized[None], dtype=np.float32),
            'feature_lengths': np.array([frames], dtype=np.int64),
        })

        frame = 0
        last_token = self.blank
        hidden = np.zeros((1, 1, 640), dtype=np.float32)
        cell = hidden.copy()
        tokens = []
        symbols_at_frame = 0
        target_length = np.array([1], dtype=np.int32)
        while frame < int(lengths[0]):
            logits, _, next_hidden, next_cell = self.decoder.run(None, {
                'f': np.ascontiguousarray(encoded[:, :, frame:frame + 1]),
                'tgt': np.array([[last_token]], dtype=np.int32),
                'tlen': target_length,
                'h_in': hidden,
                'c_in': cell,
            })
            scores = logits.ravel()
            token = int(scores[:self.blank + 1].argmax())
            duration = int(scores[self.blank + 1:].argmax())
            if token != self.blank:
                tokens.append(token)
                last_token = token
                hidden, cell = next_hidden, next_cell
                symbols_at_frame += 1
            if not duration and (token == self.blank or symbols_at_frame >= 10):
                duration = 1
            if duration:
                frame += duration
                symbols_at_frame = 0
        return self.tokenizer.decode(tokens)
