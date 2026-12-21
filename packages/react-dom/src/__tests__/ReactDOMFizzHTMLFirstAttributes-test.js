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

// Run the whole file with enableFlightHTMLFirst turned on.
jest.mock('shared/ReactFeatureFlags', () => ({
  ...jest.requireActual('shared/ReactFeatureFlags'),
  enableFlightHTMLFirst: true,
}));

global.ReadableStream =
  require('web-streams-polyfill/ponyfill/es6').ReadableStream;
global.TextEncoder = require('util').TextEncoder;

const {Writable} = require('stream');

let React;
let ReactDOMFizzServerNode;
let ReactDOMFizzServerEdge;

describe('ReactDOMFizz HTML-first attributes', () => {
  beforeEach(() => {
    jest.resetModules();
    React = require('react');
    ReactDOMFizzServerNode = require('react-dom/server.node');
    ReactDOMFizzServerEdge = require('react-dom/server.edge');
  });

  async function renderEdge(element) {
    const stream = await ReactDOMFizzServerEdge.renderToReadableStream(element);
    const reader = stream.getReader();
    let result = '';
    while (true) {
      const {done, value} = await reader.read();
      if (done) {
        return result;
      }
      result += Buffer.from(value).toString('utf8');
    }
  }

  function renderNode(element) {
    return new Promise((resolve, reject) => {
      const buffers = [];
      const writable = new Writable({
        write(chunk, encoding, callback) {
          buffers.push(Buffer.from(chunk, encoding));
          callback();
        },
        final(callback) {
          resolve(Buffer.concat(buffers).toString('utf8'));
          callback();
        },
      });
      const {pipe} = ReactDOMFizzServerNode.renderToPipeableStream(element, {
        onShellError: reject,
        onAllReady() {
          pipe(writable);
        },
      });
    });
  }

  describe.each([
    ['node', () => renderNode],
    ['edge', () => renderEdge],
  ])('%s', (label, getRender) => {
    const render = element => getRender()(element);
    it('keeps values local to each render, including oversized names', async () => {
      // A name larger than the write buffer must not be cached or reused.
      const name = 'data-' + 'x'.repeat(4096);
      for (let i = 0; i < 2; i++) {
        expect(
          await render(<div title={'a&' + i} {...{[name]: 'b<' + i}} />),
        ).toBe(
          '<div title="a&amp;' + i + '" ' + name + '="b&lt;' + i + '"></div>',
        );
      }
    });

    it('writes non-ASCII names and values', async () => {
      expect(
        await render(<div data-é="ü&" title="– done" aria-label="ok" />),
      ).toBe('<div data-é="ü&amp;" title="– done" aria-label="ok"></div>');
    });

    it('writes names past the cache limit', async () => {
      const props = {};
      let expected = '<div';
      for (let i = 0; i < 300; i++) {
        props['data-n' + i] = 'v' + i;
        expected += ' data-n' + i + '="v' + i + '"';
      }
      expected += '></div>';
      // Twice, so the second render reads the names cached by the first.
      expect(await render(<div {...props} />)).toBe(expected);
      expect(await render(<div {...props} />)).toBe(expected);
    });

    it('still sanitizes URLs', async () => {
      // eslint-disable-next-line no-script-url
      const unsafe = 'javascript:alert(1)';
      const html = await render(
        <>
          <a href={unsafe}>x</a>
          <a href="/ok?a=1&b=2">y</a>
        </>,
      );
      expect(html).not.toContain('alert');
      expect(html).toContain('<a href="/ok?a=1&amp;b=2">y</a>');
    });
  });
});
