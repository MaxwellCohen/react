/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @emails react-core
 * @jest-environment node
 */

'use strict';

jest.mock('shared/ReactFeatureFlags', () => ({
  ...jest.requireActual('shared/ReactFeatureFlags'),
  enableFlightHTMLFirst: true,
}));

let ReactServer;
let ReactServerDOMServer;
let serverAct;
let turbopackMap;

describe('ReactFlightTurbopackDOMNode HTML-first Flight', () => {
  beforeEach(() => {
    jest.resetModules();
    serverAct = require('internal-test-utils').serverAct;
    jest.mock('react', () => require('react/react.react-server'));
    jest.mock('react-server-dom-turbopack/server', () =>
      require('react-server-dom-turbopack/server.node'),
    );
    ReactServer = require('react');
    ReactServerDOMServer = require('react-server-dom-turbopack/server');
    turbopackMap = require('./utils/TurbopackMock').turbopackMap;
  });

  function App() {
    return ReactServer.createElement(
      'section',
      null,
      ReactServer.createElement(
        'h1',
        null,
        'static-heading' + ' filler'.repeat(80),
      ),
    );
  }

  async function readWebStream(stream) {
    const reader = stream.getReader();
    const decoder = new TextDecoder();
    let text = '';
    while (true) {
      const {done, value} = await reader.read();
      if (done) {
        return text;
      }
      text += decoder.decode(value, {stream: true});
    }
  }

  it('forwards htmlFirst from renderToReadableStream', async () => {
    const stream = await serverAct(() =>
      ReactServerDOMServer.renderToReadableStream(
        ReactServer.createElement(App),
        turbopackMap,
        {htmlFirst: {onValue() {}}},
      ),
    );
    const text = await readWebStream(stream);
    expect(text).toContain('$J');
    expect(text).not.toContain('static-heading');
  });

  it('forwards htmlFirst from renderToPipeableStream', async () => {
    const {PassThrough} = require('stream');
    const out = new PassThrough();
    let text = '';
    out.on('data', chunk => {
      text += chunk.toString();
    });
    const finished = new Promise(resolve => out.on('end', resolve));
    await serverAct(() =>
      ReactServerDOMServer.renderToPipeableStream(
        ReactServer.createElement(App),
        turbopackMap,
        {htmlFirst: {onValue() {}}},
      ).pipe(out),
    );
    await finished;
    expect(text).toContain('$J');
    expect(text).not.toContain('static-heading');
  });

  // @gate enableFlightTee
  it('writes late rows in the async context the request was created in', async () => {
    const {AsyncLocalStorage} = require('async_hooks');
    const {Writable} = require('stream');
    const ReactServerDOMClient = require('react-server-dom-turbopack/client.node');
    const storage = new AsyncLocalStorage();

    // Unlike a native promise, a custom thenable calls its listeners in the
    // context of whoever settles it.
    const listeners = [];
    const htmlFirst = {
      then(resolve) {
        listeners.push(resolve);
      },
    };
    const tee = ReactServerDOMClient.createTee({
      moduleMap: null,
      moduleLoading: null,
    });
    const writes = [];
    const out = new Writable({
      write(chunk, encoding, callback) {
        writes.push({text: chunk.toString(), store: storage.getStore()});
        callback();
      },
    });
    const finished = new Promise(resolve => out.on('finish', resolve));
    await serverAct(() =>
      storage.run('request', () =>
        ReactServerDOMServer.renderToPipeableStream(
          ReactServer.createElement(App),
          turbopackMap,
          {htmlFirst, tee},
        ).pipe(out),
      ),
    );
    expect(listeners.length).toBe(1);
    // Nothing rendered the stub to HTML, so its row is written late.
    await serverAct(() => storage.run('other', () => listeners[0]()));
    await finished;
    const late = writes.find(write => write.text.includes('static-heading'));
    expect(late.store).toBe('request');
  });

  // @gate enableFlightTee
  it('decodes the stubs of a payload in a runtime without a document', async () => {
    const {PassThrough, Readable} = require('stream');
    const ReactServerDOMClient = require('react-server-dom-turbopack/client.node');
    const tee = ReactServerDOMClient.createTee({
      moduleMap: null,
      moduleLoading: null,
    });
    let settle;
    const htmlFirst = new Promise(resolve => {
      settle = resolve;
    });
    const out = new PassThrough();
    let text = '';
    out.on('data', chunk => {
      text += chunk.toString();
    });
    const finished = new Promise(resolve => out.on('end', resolve));
    await serverAct(() =>
      ReactServerDOMServer.renderToPipeableStream(
        ReactServer.createElement(App),
        turbopackMap,
        {htmlFirst, tee},
      ).pipe(out),
    );
    await serverAct(() => settle());
    await finished;
    expect(text).toMatch(/^:P[0-9a-f]+$/m);
    expect(text).toContain('$J');
    expect(typeof document).toBe('undefined');
    // The payload names its stubs, and the end of the stream indexes the
    // markers of the document the stubs adopt, which is not here.
    const response = ReactServerDOMClient.createFromNodeStream(
      Readable.from([text]),
      {moduleMap: {}, moduleLoading: null},
    );
    await response;
    await new Promise(resolve => setImmediate(resolve));
  });

  // Resolves to whether `ref` was collected.
  async function isCollected(ref) {
    // Get a handle on the garbage collector without running the test with --expose-gc.
    const v8 = require('v8');
    const vm = require('vm');
    v8.setFlagsFromString('--expose-gc');
    const gc = vm.runInNewContext('gc');
    v8.setFlagsFromString('--no-expose-gc');
    const {setImmediate: realSetImmediate} = require('timers');
    for (let i = 0; i < 10 && ref.deref() !== undefined; i++) {
      await new Promise(resolve => realSetImmediate(resolve));
      gc();
    }
    return ref.deref() === undefined;
  }

  describe('the reader context', () => {
    // Renders App to a tee that is read inside a store, and resolves to
    // whether the store was collected once `finish` has run. The tee and the
    // thenable are kept, as a framework keeps them until the request ends.
    async function storeIsCollected(finish, extraOptions) {
      const {AsyncLocalStorage} = require('async_hooks');
      const {PassThrough} = require('stream');
      const ReactServerDOMClient = require('react-server-dom-turbopack/client.node');
      const storage = new AsyncLocalStorage();
      let store = {};
      const storeRef = new WeakRef(store);
      const tee = ReactServerDOMClient.createTee({
        moduleMap: null,
        moduleLoading: null,
      });
      let settle;
      const htmlFirst = new Promise((resolve, reject) => {
        settle = {resolve, reject};
      });
      let abort;
      let root;
      await serverAct(() => {
        const rendered = ReactServerDOMServer.renderToPipeableStream(
          ReactServer.createElement(App),
          turbopackMap,
          {htmlFirst, tee, onError() {}, ...extraOptions},
        );
        abort = rendered.abort;
        rendered.pipe(new PassThrough());
        root = storage.run(store, () =>
          ReactServerDOMClient.createFromTee(tee),
        );
      });
      await root;
      store = root = null;
      await serverAct(() => finish({settle, abort}));
      const collected = await isCollected(storeRef);
      // Nothing above lets go of these before the check.
      expect(tee).not.toBe(null);
      expect(htmlFirst).not.toBe(null);
      return collected;
    }

    // @gate enableFlightTee
    it("lets go of the reader's context while the htmlFirst thenable is pending", async () => {
      // The tee has closed: it reads the render to its end before the HTML
      // render is done.
      expect(await storeIsCollected(() => {})).toBe(true);
    });

    // @gate enableFlightTee
    it("lets go of the reader's context once the htmlFirst thenable resolves", async () => {
      expect(await storeIsCollected(({settle}) => settle.resolve())).toBe(true);
    });

    // @gate enableFlightTee
    it("lets go of the reader's context once the htmlFirst thenable rejects", async () => {
      expect(
        await storeIsCollected(({settle}) => settle.reject(new Error('x'))),
      ).toBe(true);
    });

    // @gate enableFlightTee
    it("lets go of the reader's context once the render is aborted", async () => {
      expect(
        await storeIsCollected(({abort}) => abort(new Error('aborted'))),
      ).toBe(true);
    });
  });

  describe('the request', () => {
    // Renders App with a tee and a thenable the framework keeps, and resolves
    // to whether the request was collected once `finish` has run and the
    // output is dropped. The onError callback is held by the request alone.
    async function requestIsCollected(finish) {
      const {PassThrough} = require('stream');
      const ReactServerDOMClient = require('react-server-dom-turbopack/client.node');
      let probe = {};
      const probeRef = new WeakRef(probe);
      const tee = ReactServerDOMClient.createTee({
        moduleMap: null,
        moduleLoading: null,
      });
      let settle;
      const htmlFirst = new Promise((resolve, reject) => {
        settle = {resolve, reject};
      });
      let abort;
      let done;
      await serverAct(async () => {
        let out = new PassThrough();
        out.on('error', () => {});
        done = new Promise(resolve => out.on('close', resolve));
        out.resume();
        const rendered = ReactServerDOMServer.renderToPipeableStream(
          ReactServer.createElement(App),
          turbopackMap,
          {
            htmlFirst,
            tee,
            onError() {
              return probe;
            },
          },
        );
        abort = rendered.abort;
        rendered.pipe(out);
        await ReactServerDOMClient.createFromTee(tee);
        out = null;
      });
      await serverAct(() => finish({settle, abort}));
      await done;
      probe = null;
      const collected = await isCollected(probeRef);
      expect(tee).not.toBe(null);
      expect(htmlFirst).not.toBe(null);
      return collected;
    }

    // @gate enableFlightTee
    it('is collected once the htmlFirst thenable resolves', async () => {
      expect(await requestIsCollected(({settle}) => settle.resolve())).toBe(
        true,
      );
    });

    // @gate enableFlightTee
    it('is collected once the htmlFirst thenable rejects', async () => {
      expect(
        await requestIsCollected(({settle}) => settle.reject(new Error('x'))),
      ).toBe(true);
    });

    // @gate enableFlightTee
    it('is collected once the render is aborted', async () => {
      expect(
        await requestIsCollected(({abort}) => abort(new Error('aborted'))),
      ).toBe(true);
    });
  });
});
