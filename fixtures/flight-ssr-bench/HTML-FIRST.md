# [Flight] Don't re-ship static server output on initial load (`enableFlightHTMLFirst`)

On first load, an RSC page sends its static markup twice: as HTML for the browser to paint, and again inside the Flight payload the browser inlines to hydrate. For markup that a Server Component renders and that never changes on the client (plain elements, inline CSS, JSON-LD), the second copy is wasted bandwidth. It also costs the server time to serialize, tee and parse.

With `enableFlightHTMLFirst` on, Flight leaves that markup out of the payload the browser receives and writes a small `$J` stub in its place. SSR still needs the real content to write the HTML, so Flight hands it over separately. The browser hydrates a stub by adopting the DOM that is already on the page.

The flag is off by default and is the only one. Payload dedupe is left to the separate upstream work.

## What gets stubbed

Static host output in host position:

- children of host elements
- children of Suspense boundaries
- `children` of Client Components (layouts, slots)
- the entries of a root element map such as `{page, layout}`, which is how Waku shapes its payload

A region is stubbed only if everything in it is static: primitive props, no `ref`, no client references, no Suspense and no pending promises. Tags that need client identity (`form`, `input`, `img`, `svg`, `title`, `link`, `meta`, and similar) are never stubbed. A `<style>` without `precedence` and `href`, and JSON or `application/ld+json` `<script>` blocks, can be. Large strings inside an stubbed region stay in that region and never reach the main stream.

Client Components are never stubbed and keep all their props. Props other than `children` (`panels`, `fallback`) stay in the payload, because the client may render them later without any server DOM behind them.

## How a framework uses it

The framework passes `htmlFirst: true` on the Flight render that feeds HTML SSR. Nothing else is needed. From there:

1. Flight stores the stubbed rows in a registry on `globalThis` and writes a `:P<id>` row into the stream.
2. The first in-process `createFrom*` on that stream claims the rows, so Fizz sees the full content and writes complete HTML. Rows that are never claimed (nothing in-process reads the stream) are released when the Flight request is garbage collected, which only happens once no consumer can still read the stream.
3. The browser has an empty registry. It sees the stubs and adopts the HTML.

Without the option nothing is stubbed. Navigation, refetch and action responses therefore need no change, and forgetting the option loses the savings but breaks nothing. React cannot tell where a stream is going, because the bytes are identical either way, so the framework has to say. It already knows which requests are which: Waku serves RSC requests under an `RSC/` URL prefix, and Next.js sends an `RSC: 1` header.

For out-of-process or custom consumers, pass `htmlFirst: {onRow, onValue}` instead. `onRow(id, json)` receives the row as JSON and `onValue(id, value)` receives the live element. The SSR-side client then takes the rows as the `htmlFirstRows` option. The same taint checks apply as on the normal path.

If a stub ends up client-rendered with no server DOM behind it (a modal or `ClientOnly` wrapper mounted after hydration, or a boundary that client-renders after a server error), React cannot recreate the content. Pass `onMissingHTML` to `createFromReadableStream` or `createFromFetch` and refetch a full payload there. Without it the stub suspends and reports an uncaught error that names the element.

On a client navigation the response is an ordinary full payload with real elements where the stubs were. If a stub's DOM already renders the new element, React keeps the stub and its DOM; if the content changed, React patches the DOM in place (see [Keeping stubs on later full payloads](#keeping-stubs-on-later-full-payloads)). Client components keep their state.

## Results

### 41-scenario corpus

Flag off against flag on at full size, summed over the 41 pages. Measured at `31b26561f1`. Gzip and brotli are of the whole document, and Flight is the inlined `<script>` payload.

| Metric | Flag off | Flag on | Change |
|---|---:|---:|---:|
| Gzip | 1,023,906 | 586,852 | −42.7% |
| Raw HTML | 14,555,714 | 7,252,862 | −50.2% |
| Inlined Flight | 9,280,754 | 1,977,902 | −78.7% |
| Brotli | 479,414 | 286,520 | −40.2% |

A few heavy pages account for most of this. The five biggest (`data-grid-server-cells`, `wide-tree`, `huge-inline-svg`, `marketing-style-jsonld`, `docs-sidebar-toc`) make up about 80% of the gzip bytes saved. The median page saves 7.8%, nine pages are within ±1%, and seven pages get slightly larger: `repeated-long-strings` (+12.4%), `tabs-panels-prop`, `nested-suspense-waterfall`, `all-client`, `suspense-fallback-shown-late`, `full-refresh-focus` and `server-element-via-props` (each under +2%). `all-client` has nothing to stub and pays for the `:P` row. See [SCENARIOS.md](./SCENARIOS.md) and `yarn scenarios:metrics`.

### Waku

Waku was used because it is easy to patch and has good RSC support; nothing here depends on it. The test page has 1000 rows. The numbers are medians over 5 rounds, with the order of the variants rotated each round.

| | Stock | Flag on, stock Waku | Flag on, Waku passes `htmlFirst: true` |
|---|---:|---:|---:|
| requests/s | 1.00 | 1.00 | 3.18× (3.13–3.22) |
| TTFB | 1.00 | 0.97 | 0.45× |
| inlined Flight | 823,655 B | 823,655 B | 18,978 B |
| gzip HTML | 130,459 B | 130,460 B | 60,889 B |

With the flag on and no opt-in, Waku's output is byte-identical to stock. A second page whose rows are Client Components gets 1.10×. On every variant the page hydrates, the counters work, there are no console errors, and a client navigation fetches the full payload (602,063 B) and renders all 1000 rows. The patch is the `rsc-html-first-optin` branch of `MaxwellCohen/wakujs`. It has two parts: the HTML render passes `htmlFirst: true`, and `Root` passes `onMissingHTML` for the initial payload and refetches that payload in full when React asks (about 15 lines).

### Next.js 16.4.6

Patch: `MaxwellCohen/next.js` branch `html-first/16.4`. Dynamic HTML renders, PPR resumes and the staged render behind cached navigations pass `htmlFirst: true`; prerendered pages inline their payload decoded and re-encoded with stubbing (no Server Component runs twice), while the stored `.rsc` stays complete; hydration and the client cache's decode pass `onMissingHTML`, which refetches the current route and keeps the client caches.

| 1000-row table | stock | patched |
|---|---|---|
| inlined Flight, dynamic | 765,297 B | 23,219 B |
| inlined Flight, prerendered | 765,415 B | 28,760 B |
| requests/s | 1.00 | 2.79× |
| main thread on `router.refresh()` (first, second) | 18 ms, 12 ms | 19 ms, 10 ms |
| DOM nodes after leaving the page | 256 | 75 |

Next's own e2e suites (52, including Cache Components and PPR), with the canary build in Next's stable slots and the experimental build in its experimental slots: 871 pass, none fail.

Next needed these on top of the first version of this PR: Fragment children stay in host position; plain data (objects, arrays, Maps) keeps the position it is in; void elements are never stubbed on their own; `renderToReadableStream` in the Turbopack and unbundled Node builds forwards the option; late rows; adopted nodes shared between decodes of one payload; the server's inline `display` kept across Activity; detached stubs kept as a snapshot; and keeping stubs on later full payloads (below).

### Keeping stubs on later full payloads

A refresh, a server action that revalidates, or returning to a PPR page brings real elements where the stubs are. React sees a type change (the stub is a function component) and rebuilds that DOM: 1,044 nodes and 46 ms of main thread on the table page, against 18 ms for stock. `ReactChildFiber` now asks the host config, at the two places a type mismatch replaces a child, whether the stub's DOM already renders the new element (`instanceMatchesStaticElement`). If so the stub fiber is reused; if the content differs, the host config patches the DOM in place. The check is behind `enableFlightHTMLFirst && supportsHydration`, only runs on fibers whose type carries `REACT_STATIC_STUB_TYPE`, and suspends on lazy content that hasn't loaded, like rendering the element would. Alternatives that were tested and rejected:

- No reconciler involvement: the rebuild above.
- The stub as a host element of the same tag, so the real element is an ordinary update: React replaces the server's children on that update.
- The stub as a dehydrated Suspense boundary: the boundary keeps the server DOM until the real element arrives, then it is client rendered and the original nodes are replaced.

A stub that unmounts keeps its node's attributes and HTML as strings, so a later mount (Back) can rebuild it without a request. Keeping the node instead held about 14,000 detached nodes for the table page; keeping nothing made Back refetch the route. With the snapshot the page left in Next's cache uses less memory than stock, which keeps the whole element tree.

## Correctness

With the recovery wired, a modal whose static children mount only after a click shows its content, the same as stock. Without the recovery, the same page reports an uncaught error and never shows the content. (`waku-htmlfirst-bench`, page `late-modal`, three variants.)

The corpus (`yarn scenarios:check --size full --variants off,all --browser chromium`) loads each page with and without the flag and checks that:

- the hydrated DOM and the DOM after interaction are equal,
- there are no console or hydration errors,
- the page still works after a client navigation to a full payload.

All 41 pass in Chromium at `31b26561f1`. The DOM comparison normalizes style spacing, zero-length CSS units (`0px` against `0`) and attribute order. Firefox and WebKit passed on earlier commits and have not been run on this one.

Other checks:

- `yarn e2e`: hydration adopts the same DOM nodes (1000 of 1000 rows, `<style>`, JSON-LD) with no warnings, and the counters work.
- Jest, December 13, 2026, after merging `main` at `bd1b10d824`: the four HTML-first suites, 99 tests, pass on experimental, experimental production and stable. The browser corpus and benchmarks were not rerun after this merge.
- Jest: `ReactFlightDOMBrowserHTMLFirstStatic-test` and `ReactFlightDOMBrowserHTMLFirst-test` cover leakage, hydration inside Suspense, keyed children, taint on live rows, navigation to different content, root element maps, and the flag with no option leaving the stream alone.
- `node e2e/bindings-smoke.js` runs every bundler binding (webpack, turbopack, parcel, unbundled, esm).

## Limits

- The hoisted `<head>` content of a page can differ from stock in which preload links appear. Resources that matter are the same.
- Four Jest tests fail in this environment on the base commit as well (three Node Buffer-pool checks under Node 26 and one Edge outlining timeout).
- Stubbing Client Components themselves is out of scope. It needs a guarantee that the component does nothing in the browser.
