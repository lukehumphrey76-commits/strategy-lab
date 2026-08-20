#!/bin/sh
# Assemble the single-file tool from readable sources. Run from the repo root:
#   sh src/build.sh   ->  writes index.html
{
  cat src/head.html          # page + styles + opening <script>
  cat src/vendor-libs.js     # SheetJS (Apache-2.0) + html2canvas (MIT), unmodified minified vendor code
  echo '/* ===== engine.js ===== */';   cat src/engine.js
  echo '/* ===== analysis.js ===== */'; cat src/analysis.js
  echo '/* ===== v2_app.js ===== */';   cat src/app.js
  printf '</script></body></html>'
} > index.html
node --check src/engine.js && node --check src/analysis.js && node --check src/app.js && echo "build OK -> index.html"
