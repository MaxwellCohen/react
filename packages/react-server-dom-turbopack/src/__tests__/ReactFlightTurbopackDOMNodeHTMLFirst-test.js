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

  it('writes late rows in the async context the request was created in', async () => {
    const {AsyncLocalStorage} = require('async_hooks');
    const {Writable} = require('stream');
    const ReactServerDOMClient = require('react-server-dom-turbopack/client.edge');
    const storage = new AsyncLocalStorage();

    // The consumer in this process reads the bytes from a web stream, so it
    // claims the rows and settles them in its own context.
    let controller;
    const bytes = new ReadableStream({
      start(c) {
        controller = c;
      },
    });
    const writes = [];
    const out = new Writable({
      write(chunk, encoding, callback) {
        writes.push({text: chunk.toString(), store: storage.getStore()});
        controller.enqueue(new Uint8Array(chunk));
        callback();
      },
      final(callback) {
        controller.close();
        callback();
      },
    });
    const finished = new Promise(resolve => out.on('finish', resolve));
    await serverAct(() => {
      storage.run('request', () =>
        ReactServerDOMServer.renderToPipeableStream(
          ReactServer.createElement(App),
          turbopackMap,
          {htmlFirst: true},
        ).pipe(out),
      );
      storage.run('other', () =>
        ReactServerDOMClient.createFromReadableStream(bytes, {
          serverConsumerManifest: {moduleMap: null, moduleLoading: null},
        }),
      );
    });
    await finished;
    // Nothing rendered the stub to HTML, so its row is written late.
    const late = writes.find(write => write.text.includes('static-heading'));
    expect(late.store).toBe('request');
  });
});
