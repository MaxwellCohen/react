/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @emails react-core
 * @jest-environment ./scripts/jest/ReactDOMServerIntegrationEnvironment
 */

'use strict';

import {patchMessageChannel} from '../../../../scripts/jest/patchMessageChannel';

global.ReadableStream =
  require('web-streams-polyfill/ponyfill/es6').ReadableStream;
global.TextEncoder = require('util').TextEncoder;
global.TextDecoder = require('util').TextDecoder;

let React;
let ReactDOMFizzServer;
let ReactDOMFizzStatic;
let Suspense;
let serverAct;

describe('ReactDOMFizzServer declarative patching resume', () => {
  beforeEach(() => {
    jest.resetModules();
    // Off in every channel. Every test in this file runs with it turned on.
    require('shared/ReactFeatureFlags').enableFizzDeclarativePatching = true;
    window.setTimeout = setTimeout;
    patchMessageChannel();
    serverAct = require('internal-test-utils').serverAct;
    React = require('react');
    ReactDOMFizzServer = require('react-dom/server.browser');
    ReactDOMFizzStatic = require('react-dom/static.browser');
    Suspense = React.Suspense;
  });

  async function readContent(stream) {
    const reader = stream.getReader();
    let content = '';
    while (true) {
      const {done, value} = await reader.read();
      if (done) {
        return content;
      }
      content += Buffer.from(value).toString('utf8');
    }
  }

  function occurrences(haystack, needle) {
    return haystack.split(needle).length - 1;
  }

  // Prerenders `render(dynamic)` where every `dynamic(children)` is a hole that is
  // only filled in when resuming, then resumes it.
  async function prerenderAndResume(prerenderOptions, render) {
    let resolve;
    const promise = new Promise(r => (resolve = r));
    let prerendering = true;
    function Dynamic({children}) {
      if (prerendering) {
        React.use(promise);
      }
      return children;
    }
    function Content() {
      return (
        <Dynamic>
          <p>content</p>
        </Dynamic>
      );
    }
    function App() {
      if (render !== undefined) {
        return render(Dynamic);
      }
      return (
        <div>
          <Suspense fallback="loading">
            <Content />
          </Suspense>
        </div>
      );
    }

    const controller = new AbortController();
    let pending;
    await serverAct(() => {
      pending = ReactDOMFizzStatic.prerender(<App />, {
        signal: controller.signal,
        onError() {},
        ...prerenderOptions,
      });
    });
    await serverAct(() => controller.abort());
    const prerendered = await pending;
    expect(prerendered.postponed).not.toBe(null);
    const prelude = await readContent(prerendered.prelude);

    prerendering = false;
    const resumed = await serverAct(() =>
      ReactDOMFizzServer.resume(
        <App />,
        JSON.parse(JSON.stringify(prerendered.postponed)),
      ),
    );
    const resumeOut = await readContent(resumed);
    resolve();
    return {prelude, resumeOut};
  }

  it('resumes a declarative prerender with <template for>', async () => {
    const {prelude, resumeOut} = await prerenderAndResume({
      unstable_declarativePatching: true,
    });
    expect(prelude).toContain('<?start name="B:0">');
    expect(prelude).not.toContain('<template id="B:');
    expect(resumeOut).toContain(
      '<template for="B:0"><p>content</p></template>',
    );
    // $RP was set up by the prelude. The resumed patches only need the call.
    expect(occurrences(prelude, '$RP()</script>')).toBe(1);
    expect(occurrences(prelude + resumeOut, '$RP=')).toBe(1);
    expect(resumeOut).toContain('</template><script>$RP()</script>');
    expect(occurrences(resumeOut, '<script')).toBe(1);
    expect(resumeOut).not.toContain('$RC(');
    expect(resumeOut).not.toContain('<div hidden id="S:');
  });

  it('resumes a boundary that has static content around the hole as one patch', async () => {
    const {prelude, resumeOut} = await prerenderAndResume(
      {unstable_declarativePatching: true},
      Dynamic => (
        <div>
          <Suspense fallback="loading">
            <section>
              <h1>static</h1>
              <Dynamic>
                <p>dynamic</p>
              </Dynamic>
            </section>
          </Suspense>
        </div>
      ),
    );
    // A patch replaces the whole range, so nothing of the boundary is in the prelude
    // but its fallback, and resuming renders all of its content.
    expect(prelude).toContain('<?start name="B:0">loading<?end>');
    expect(prelude).not.toContain('static');
    expect(resumeOut).toBe(
      '<template for="B:0"><section><h1>static</h1><p>dynamic</p></section></template><script>$RP()</script>',
    );
  });

  it('resumes a boundary with several holes and a nested boundary as one patch', async () => {
    const {prelude, resumeOut} = await prerenderAndResume(
      {unstable_declarativePatching: true},
      Dynamic => (
        <div>
          <Suspense fallback="loading">
            <section>
              <Dynamic>
                <p>first</p>
              </Dynamic>
              <Suspense fallback="loading inner">
                <Dynamic>
                  <p>inner</p>
                </Dynamic>
              </Suspense>
              <Dynamic>
                <p>last</p>
              </Dynamic>
            </section>
          </Suspense>
        </div>
      ),
    );
    expect(prelude).toContain('<?start name="B:0">loading<?end>');
    expect(prelude).not.toContain('loading inner');
    expect(resumeOut).toBe(
      '<template for="B:0"><section><p>first</p><!--$--><p>inner</p><!--/$--><p>last</p></section></template><script>$RP()</script>',
    );
  });

  it('resumes a postponed boundary inside a boundary that completed in the prelude', async () => {
    const {prelude, resumeOut} = await prerenderAndResume(
      {unstable_declarativePatching: true},
      Dynamic => (
        <div>
          <Suspense fallback="loading outer">
            <section>
              <h1>static</h1>
              <Suspense fallback="loading inner">
                <b>inner static</b>
                <Dynamic>
                  <p>inner</p>
                </Dynamic>
              </Suspense>
            </section>
          </Suspense>
        </div>
      ),
    );
    expect(prelude).toContain('<h1>static</h1>');
    expect(prelude).toContain('<?start name="B:0">loading inner<?end>');
    expect(prelude).not.toContain('inner static');
    expect(resumeOut).toBe(
      '<template for="B:0"><b>inner static</b><p>inner</p></template><script>$RP()</script>',
    );
  });

  it('resumes a classic prerender with $RC', async () => {
    const {prelude, resumeOut} = await prerenderAndResume({});
    expect(prelude).not.toContain('<?start');
    expect(resumeOut).toContain('$RC(');
    expect(resumeOut).not.toContain('<template for');
  });
});
