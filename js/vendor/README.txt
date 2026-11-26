@zxing/library 0.21.3 (UMD, https://github.com/zxing-js/library), Apache License 2.0 — see ZXING-LICENSE.
Загружается только при открытии сканера штрихкодов, если в браузере нет встроенного BarcodeDetector.

@anthropic-ai/sdk 1.14.0 (браузерная сборка esbuild, https://github.com/anthropics/anthropic-sdk-typescript), Apache License 2.0 — see ANTHROPIC-SDK-LICENSE.
Загружается только при первом обращении к нейросети (разбор фото, причёска, образ). Пересобрать:
  npm i @anthropic-ai/sdk esbuild && echo "import A from '@anthropic-ai/sdk'; import {jsonSchemaOutputFormat as j} from '@anthropic-ai/sdk/helpers/json-schema'; window.NFAnthropic={Anthropic:A,jsonSchemaOutputFormat:j};" > e.mjs
  npx esbuild e.mjs --bundle --minify --format=iife --platform=browser --target=es2019 --outfile=js/vendor/anthropic-sdk.min.js
