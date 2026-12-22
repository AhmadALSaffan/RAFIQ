# Third-party notices

Rafiq includes source code from the projects below. Each keeps its own license.

## Arc UI

The components in `apps/desktop/src/components/arc/` (toast stack, usage meter, donut chart,
progress, timeline, tree view, code block, copy button, tabs, drawer, rich text
editor, file dropzone, badge, text reveal, and their motion tokens) are adapted from the free
components of Arc UI — <https://uiarc.dev>, <https://github.com/kuratlielia/arc-library>.
Rafiq's changes: its own icons (Tabler), its theme tokens, right-to-left layout, and labels in
Arabic, English and Russian.

```
MIT License

Copyright (c) 2026 Elia Kuratli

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
```

## EasyUI

The components in `apps/desktop/src/components/easy/` (breadcrumb, typewriter
button, airport matrix clock, skeleton and rainbow button) are adapted from EasyUI —
<https://easyui.site>, <https://github.com/Surajmaurya1/easyui>. Rafiq's changes: its theme
tokens, right-to-left layout, labels in Arabic, English and Russian, Arabic city names beside
the clock, and options with icons in the menu.

```
MIT License

Copyright (c) 2026 Suraj Maurya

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
```

## cobe

The globe behind the pages (`apps/desktop/src/components/agent/GlobeBackdrop.tsx`) is drawn
with [cobe](https://github.com/shuding/cobe), installed from npm under the MIT license —
Copyright (c) 2021 Shu Ding. Its license ships with the package.

The agent components in `apps/desktop/src/components/agent/` (commit summary, file tree,
thought chain, streaming text and the tool-card states) were written for Rafiq after the
descriptions of components on [21st.dev](https://21st.dev); no code was copied from them.

## CodeMirror and Lezer

The notes editor (`apps/desktop/src/components/notes/NoteEditor.tsx`) is built on
[CodeMirror](https://codemirror.net) (`@codemirror/state`, `view`, `commands`, `language`,
`lang-markdown`) and [Lezer](https://lezer.codemirror.net) (`@lezer/highlight`), installed
from npm under the MIT license — Copyright (C) 2018-2021 by Marijn Haverbeke and others.
Their licenses ship with the packages.

## three.js

The motion page's 3D layers (`apps/desktop/src/features/motion/engine/three/`) are drawn with
[three.js](https://threejs.org) and its add-ons (RoomEnvironment, RoundedBoxGeometry,
GLTFLoader, SVGLoader, BufferGeometryUtils, SkeletonUtils), installed from npm under the MIT
license — Copyright © 2010-2026 three.js authors. Its license ships with the package.

## Draco

Compressed 3D models are read with Google's [Draco](https://github.com/google/draco) decoder
(`apps/desktop/public/draco/`, as shipped with three.js), under the Apache License 2.0 —
<https://www.apache.org/licenses/LICENSE-2.0>.

## Film material

Nothing here ships with Rafiq: it's downloaded when a film asks for it, and each project keeps
its credits. Skies, models and materials come from [Poly Haven](https://polyhaven.com) (CC0),
planet maps from [Solar System Scope](https://www.solarsystemscope.com/textures/) (CC BY 4.0),
spacecraft and photos from NASA (its media guidelines).

## KaTeX, remark-math and rehype-katex

Formulas in replies are drawn with [KaTeX](https://katex.org) (its code, styles and fonts) through
`remark-math` and `rehype-katex`, installed from npm under the MIT license — Copyright (c)
2013-2020 Khan Academy and other contributors; Copyright (c) Junyoung Choi.
Their licenses ship with each package.

## Open Peeps

The hand-drawn people (`apps/desktop/src/assets/people/`) are [Open Peeps](https://www.openpeeps.com)
by Pablo Stanley, released under CC0, drawn into files with `react-peeps` (MIT, Copyright (c)
2020-present, Emre Çakır) by `apps/desktop/scripts/people.cjs`.

## Radix UI primitives

`@radix-ui/react-tabs` and `@radix-ui/react-dialog` (used by the tabs and the drawer) are
installed from npm under the MIT license — Copyright (c) 2022 WorkOS. Their license ships with
each package.
