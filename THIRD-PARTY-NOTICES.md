# Third-party notices

PagePilot is distributed under GPL-3.0. This distribution includes the following software; its notices and licenses remain applicable.

* **Chatbox 1.20.3**, chatboxai/chatbox, GPL-3.0. Tag `v1.20.3`, commit `d3cd0ad1e6a1127bbbf3991bb5296c181f4cbdeb`. The official binary is extracted, never installed. Reproducible patches are in `chatbox/prepare.cjs`, `bootstrap.cjs`, and `preload.cjs`. `Chatbox/provenance.json` records before/after hashes. The release source archive includes the exact upstream Chatbox source archive.
* **word-mcp-live 1.6.21**, Yüce Karapazar and GongRzhe, MIT. Exact vendored source and license: `vendor/word-mcp-live`. Built upon GongRzhe/Office-Word-MCP-Server. Attribution does not imply endorsement.
* **Electron 44.7.0**, Electron contributors, MIT and Chromium third-party licenses. Preserve `Browser/LICENSE*` and `Browser/LICENSES.chromium.html`.
* **Python 3.12.10**, Python Software Foundation. Preserve `Python/LICENSE.txt`.
* **pyxlsb 1.0.10**, William Turner, LGPL-3.0-or-later. Unmodified Python source and license are included in the portable runtime for XLSB cached-value reads.
* Python dependencies are locked in `requirements-lock.txt`; distribution metadata and licenses remain in `Python/Lib/site-packages/*.dist-info`.
* Microsoft Office interop metadata is embedded from the build-selected PIA and Extensibility reference assembly. Version 0.4.8 was compiled with the locally available Office 15 PIA; the base API target remains Word 14. Office itself and the .NET Framework are not bundled. Microsoft Word must be separately licensed.
* **pypdfium2 5.15.2**, BSD-3-Clause / Apache-2.0, with bundled **PDFium** and its third-party dependencies. Preserve the entire `Python/Lib/site-packages/pypdfium2-5.15.2.dist-info/licenses` tree, including `BUILD_LICENSES/pdfium.txt` and the dependency licenses. See [upstream distribution guidance](https://pypdfium2.readthedocs.io/en/stable/readme.html#licensing).
* **openpyxl 3.1.5**, **et_xmlfile 2.0.0**, **python-pptx 1.0.2**, **xlrd 2.0.2**, **XlsxWriter 3.3.1**, and **striprtf 0.0.35** provide local document extraction and working-paper writing. Their original license files are preserved in each distribution's `.dist-info` directory. These tools do not include or license Microsoft Office.

Upstream downloads: https://github.com/chatboxai/chatbox/releases/tag/v1.20.3 , https://github.com/ykarapazar/word-mcp-live , https://www.python.org/downloads/release/python-31210/ , https://github.com/electron/electron/releases/tag/v44.7.0 .

* **GridPilot** (ionize1080/GridPilot) informed the icon drawing approach, owned Electron window docking and composer approval interaction. PagePilot supplies its own document/search/bookmark/gear artwork and Word integration.
* **pi-heif 1.4.0** provides HEIF decoding. The Python wrapper is BSD-3-Clause. The Windows wheel includes LGPL libraries. Keep its binaries and the complete `pi_heif-1.4.0.dist-info/licenses` directory with its notices, versions and corresponding source links. See [pi-heif](https://github.com/bigcat88/pillow_heif).
* Archive formats other than ZIP use available [libarchive](https://github.com/libarchive/libarchive) interfaces in the Windows system library. PagePilot does not bundle that DLL.

* This software uses [FFmpeg 8.1.4](https://ffmpeg.org/) under the [GNU LGPL v2.1 or later](https://ffmpeg.org/legal.html). The separate ffmpeg.exe and ffprobe.exe programs are built from unmodified [upstream sources](https://ffmpeg.org/releases/ffmpeg-8.1.4.tar.xz) without network, GPL or nonfree components. The license is included in Media/COPYING.LGPLv2.1. The [matching source package](https://github.com/ionize1080/PagePilot/releases/download/v0.6.1/PagePilot-0.6.1-source.zip) contains upstream-source/ffmpeg-8.1.4.tar.xz. Run bash scripts/Build-Media.sh in Ubuntu 22.04 x64 to rebuild or replace the tools. PagePilot calls them as independent command-line programs.
* The media programs include [dav1d 1.6.0](https://download.videolan.org/pub/videolan/dav1d/1.6.0/) by VideoLAN and contributors for AV1 decoding. Preserve Media/COPYING.dav1d. Corresponding sources are included in upstream-source/dav1d-1.6.0.tar.xz in the same source package.


## Portable OCR

* Microsoft Visual C++ Redistributable x64 14.50.35719.0, © Microsoft Corporation. The app-local runtime for ONNX Runtime includes msvcp140.dll, msvcp140_1.dll, vcruntime140.dll and vcruntime140_1.dll. These components are subject to Microsoft's [Visual C++ redistribution terms](https://learn.microsoft.com/en-us/cpp/windows/redistributing-visual-cpp-files).

* [PaddleOCR PP-OCRv6](https://github.com/PaddlePaddle/PaddleOCR) detection (tiny) and recognition (small) models, exported to ONNX by [RapidAI/RapidOCR](https://modelscope.cn/models/RapidAI/RapidOCR) v3.10.0. Apache-2.0. See `bridge/ocr/PaddleOCR-LICENSE.txt` and `RapidOCR-LICENSE.txt`.
* [Microsoft ONNX Runtime](https://github.com/microsoft/onnxruntime) 1.24.4 CPU for Windows x64, MIT. The CPU DLL, license and third-party notices are extracted from the pinned wheel. No Python inference environment is required.
* The Rust worker links `ort` 2.0.0-rc.12 and its dependencies. See `native/pagepilot-ocr/Cargo.lock` and the bundled `bridge/ocr/Rust-ThirdPartyNotices.txt`. Build inputs and SHA-256 pins are in `scripts/Prepare-OCR.py`.
