# Third-party notices

The provider connection recipes and session-sticky cooldown strategy were informed by
[anomalyco/opencode](https://github.com/anomalyco/opencode), inspected at commit
`501b15af26`. This package is an independent Pi implementation, not an OpenCode
client or a claim of provider partnership.

Relevant upstream source:
- `packages/core/src/plugin/websearch/{exa,parallel,firecrawl,tavily,tinyfish,mcp}.ts`
- `packages/core/src/websearch.ts`
- `packages/core/src/tool/plugin/webfetch.ts`

The upstream MIT notice is reproduced below.

MIT License

Copyright (c) 2025 opencode

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.


Runtime libraries retain their own licenses: `@mozilla/readability`,
`linkedom`, `turndown`, and `turndown-plugin-gfm`. See their installed package
LICENSE files. They are ordinary dependencies, not vendored source. Pi's
host packages and TypeBox are peers supplied by Pi.
