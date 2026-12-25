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

const MODELS = { en: ENGLISH };
for (const code of 'bg hr cs da nl et fi fr de el hu it lv lt mt pl pt ro ru sk sl es sv uk'.split(' ')) MODELS[code] = EUROPEAN;

const names = new Intl.DisplayNames('en', { type: 'language' });
const languageName = (code) => names.of(code);

const [english, ...others] = Object.keys(MODELS).map((code) => ({ code, name: languageName(code) }));
const LANGUAGES = [english, ...others.sort((a, b) => a.name.localeCompare(b.name, 'en'))];

const modelFor = (code) => MODELS[code] ?? ENGLISH;

module.exports = { LANGUAGES, languageName, modelFor };
