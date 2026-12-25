// The speech models, each from one fixed version, so a file can never change under an installed copy.
const ENGLISH = { bundled: true };

const EUROPEAN = {
  name: 'sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8',
  url: 'https://huggingface.co/csukuangfj/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8/resolve/1b9656b62082e659d631466eedad15e7fa75b2e0',
  files: [
    { name: 'encoder.int8.onnx', size: 653_312_901, sha256: '75746d7d8c3c386eb12e4a853f97bc821c577f2635aba078777ed3466c5dfd2f' },
    { name: 'decoder.int8.onnx', size: 11_845_274, sha256: '0222a86147299d4dee90edf95b6d13827edb42ad8b7c9cf0b2582f030937c0b5' },
    { name: 'joiner.int8.onnx', size: 6_355_277, sha256: 'cbd02f3696e9944970111fb439d9c3fd365a80374565f13f2b9c7007d253fc98' },
    { name: 'tokens.txt', size: 93_939, sha256: 'd58544679ea4bc6ac563d1f545eb7d474bd6cfa467f0a6e2c1dc1c7d37e3c35d' },
  ],
};

// Has to hear speech while it arrives: started after the speaker stops, it would be too slow.
const TURKISH = {
  live: true,
  name: 'sherpa-onnx-nemotron-3.5-asr-streaming-0.6b-560ms-int8-2026-06-11',
  url: 'https://huggingface.co/csukuangfj2/sherpa-onnx-nemotron-3.5-asr-streaming-0.6b-560ms-int8-2026-06-11/resolve/ab43d895f5985b1bbab8b6eac8607fcdc05343f3',
  files: [
    { name: 'encoder.int8.onnx', size: 657_601_403, sha256: '012e9321373af99021415e0b0eb3ec827b4be3153be6f30d9b448fe65e896e68' },
    { name: 'decoder.int8.onnx', size: 14_978_075, sha256: '19f9c98fc6d0a2c33a65a43b36fdb2e914c26c0aa9764be3aebc502a1e982fb0' },
    { name: 'joiner.int8.onnx', size: 9_504_438, sha256: '4101c7c679a0bc30483794b27a059e34e79232aa2068d78d51231a22c8b0d7ce' },
    { name: 'tokens.txt', size: 131_440, sha256: '729cc103155bafa785f9cd45746cd41cabe97eab7182fc04d594129587958f8a' },
  ],
};

const MODELS = { en: ENGLISH, tr: TURKISH };
for (const code of 'bg hr cs da nl et fi fr de el hu it lv lt mt pl pt ro ru sk sl es sv uk'.split(' ')) MODELS[code] = EUROPEAN;

const names = new Intl.DisplayNames('en', { type: 'language' });
const languageName = (code) => names.of(code);

const [english, ...others] = Object.keys(MODELS).map((code) => ({ code, name: languageName(code) }));
const LANGUAGES = [english, ...others.sort((a, b) => a.name.localeCompare(b.name, 'en'))];

const modelFor = (code) => MODELS[code] ?? ENGLISH;

module.exports = { LANGUAGES, languageName, modelFor };
