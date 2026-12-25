# Third-party work in Cheetah

- **Speech recognition model:** [Parakeet TDT 110M](https://huggingface.co/nvidia/parakeet-tdt_ctc-110m) by NVIDIA, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/),
  converted to ONNX and reduced to int8 by the [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx) project. Bundled unmodified from their release.
- **Speech models for other languages**, not part of the installer but downloaded when you ask for them, both converted to ONNX and reduced
  to int8 by the sherpa-onnx project:
  - [Parakeet TDT 0.6B v3](https://huggingface.co/nvidia/parakeet-tdt-0.6b-v3) by NVIDIA, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
  - [Nemotron 3.5 ASR](https://huggingface.co/nvidia/nemotron-3.5-asr-streaming-0.6b) by NVIDIA, [OpenMDW 1.1](https://openmdw.ai/license/1-1/), for Turkish.
- **Speech engine:** [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx), Apache License 2.0, which includes ONNX Runtime, MIT License.
- **App framework:** [Electron](https://www.electronjs.org), MIT License.
- **Libraries:** `openai` and `@anthropic-ai/sdk` (Apache License 2.0), `ignore` and `electron-updater` (MIT License).
- **Typeface:** [Instrument Sans](https://github.com/Instrument/instrument-sans), SIL Open Font License 1.1. The licence is in `ui/fonts/LICENSE.txt`.
- **Icons:** the settings and close icons are drawn after [Lucide](https://lucide.dev), ISC License.
- **Design guide:** the screens were designed with [unslop](https://github.com/heydamir/unslop) by Damir Sokolovsky, CC BY 4.0.
