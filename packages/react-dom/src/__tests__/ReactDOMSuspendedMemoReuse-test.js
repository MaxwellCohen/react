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

let JSDOM;
let Stream;
let React;
let ReactDOMClient;
let ReactDOMFizzServer;
let ReactDOMServer;
let act;
let container;
let useMemo;
let useRef;
let useState;
let useId;
let use;
let Suspense;
let Activity;
let c;

// When a component suspends, the next render of it starts from the hooks of
// the render that suspended. This covers hydration of server rendered HTML and
// the retry of a suspended component in Fizz.
describe('ReactDOMSuspendedMemoReuse', () => {
  beforeEach(() => {
    jest.resetModules();
    JSDOM = require('jsdom').JSDOM;
    const jsdom = new JSDOM(
      '<!DOCTYPE html><html><head></head><body><div id="container">',
      {runScripts: 'dangerously'},
    );
    global.window = jsdom.window;
    global.document = jsdom.window.document;
    global.navigator = jsdom.window.navigator;
    global.Node = jsdom.window.Node;
    global.requestAnimationFrame = jsdom.window.requestAnimationFrame = cb =>
      setTimeout(cb);
    container = document.getElementById('container');

    React = require('react');
    ReactDOMClient = require('react-dom/client');
    ReactDOMFizzServer = require('react-dom/server');
    ReactDOMServer = ReactDOMFizzServer;
    Stream = require('stream');
    ({act} = require('internal-test-utils'));
    c = require('react/compiler-runtime').c;
    useMemo = React.useMemo;
    useRef = React.useRef;
    useState = React.useState;
    useId = React.useId;
    use = React.use;
    Suspense = React.Suspense;
    Activity = React.Activity;
  });

  afterEach(() => {
    document.body.innerHTML = '';
  });

  function makeThenable() {
    let resolve;
    const thenable = new Promise(r => {
      resolve = value => {
        thenable.status = 'fulfilled';
        thenable.value = value;
        r(value);
      };
    });
    return {thenable, resolve};
  }

  function fulfilled(value) {
    return {
      then() {},
      status: 'fulfilled',
      value,
    };
  }

  // The server has the data, the client has to wait for it.
  function setupData() {
    const state = {isServer: true, requests: [], pending: []};
    state.fetch = id => {
      if (state.isServer) {
        return fulfilled(id);
      }
      const {thenable, resolve} = makeThenable();
      state.requests.push(id);
      state.pending.push(() => resolve(id));
      return thenable;
    };
    state.resolveAll = async () => {
      const pending = state.pending;
      state.pending = [];
      await act(() => pending.forEach(resolve => resolve()));
    };
    return state;
  }

  function serverRender(element) {
    container.innerHTML = ReactDOMServer.renderToString(element);
  }

  // @gate enableSuspendedMemoReuse
  it('hydrates a boundary that suspends on a promise from useMemo', async () => {
    const data = setupData();
    const clicks = [];
    function Child({id}) {
      const p = useMemo(() => data.fetch(id), [id]);
      const value = use(p);
      return (
        <button onClick={() => clicks.push(value)}>{'value ' + value}</button>
      );
    }
    function App() {
      return (
        <Suspense fallback="Loading">
          <Child id="a" />
        </Suspense>
      );
    }
    serverRender(<App />);
    const button = container.querySelector('button');
    expect(button.textContent).toBe('value a');

    data.isServer = false;
    await act(() => {
      ReactDOMClient.hydrateRoot(container, <App />);
    });
    expect(data.requests).toEqual(['a']);
    // Still dehydrated.
    expect(container.querySelector('button')).toBe(button);
    await data.resolveAll();
    expect(data.requests).toEqual(['a']);
    expect(container.querySelector('button')).toBe(button);
    await act(() => button.click());
    expect(clicks).toEqual(['a']);
  });

  // @gate enableSuspendedMemoReuse
  it('hydrates a hidden Activity that suspends on a promise from useMemo', async () => {
    const data = setupData();
    function Child({id}) {
      const p = useMemo(() => data.fetch(id), [id]);
      return <span>{'value ' + use(p)}</span>;
    }
    function App({mode}) {
      return (
        <Activity mode={mode}>
          <Child id="a" />
        </Activity>
      );
    }
    serverRender(<App mode="hidden" />);

    data.isServer = false;
    let root;
    await act(() => {
      root = ReactDOMClient.hydrateRoot(container, <App mode="hidden" />);
    });
    expect(data.requests).toEqual(['a']);
    await data.resolveAll();
    await act(() => root.render(<App mode="visible" />));
    expect(data.requests).toEqual(['a']);
    expect(container.textContent).toBe('value a');
  });

  // @gate enableSuspendedMemoReuse
  it('hydrates the root when the shell suspends', async () => {
    const data = setupData();
    const clicks = [];
    function App({id}) {
      const p = useMemo(() => data.fetch(id), [id]);
      const value = use(p);
      return (
        <button onClick={() => clicks.push(value)}>{'value ' + value}</button>
      );
    }
    serverRender(<App id="a" />);
    const button = container.querySelector('button');

    data.isServer = false;
    await act(() => {
      ReactDOMClient.hydrateRoot(container, <App id="a" />);
    });
    expect(data.requests).toEqual(['a']);
    await data.resolveAll();
    expect(data.requests).toEqual(['a']);
    expect(container.querySelector('button')).toBe(button);
    await act(() => button.click());
    expect(clicks).toEqual(['a']);
  });

  // @gate enableSuspendedMemoReuse
  it('hydrates a child that reads the promise of its parent', async () => {
    const data = setupData();
    const clicks = [];
    function Child({promise}) {
      const value = use(promise);
      return (
        <button onClick={() => clicks.push(value)}>{'value ' + value}</button>
      );
    }
    function Parent({id}) {
      const p = useMemo(() => data.fetch(id), [id]);
      return <Child promise={p} />;
    }
    function App() {
      return (
        <Suspense fallback="Loading">
          <Parent id="a" />
        </Suspense>
      );
    }
    serverRender(<App />);
    const button = container.querySelector('button');

    data.isServer = false;
    await act(() => {
      ReactDOMClient.hydrateRoot(container, <App />);
    });
    expect(data.requests).toEqual(['a']);
    await data.resolveAll();
    expect(data.requests).toEqual(['a']);
    expect(container.querySelector('button')).toBe(button);
    await act(() => button.click());
    expect(clicks).toEqual(['a']);
  });

  // @gate enableSuspendedMemoReuse
  it('hydrates a component that uses the compiler memo cache', async () => {
    const data = setupData();
    function Child() {
      const $ = c(2);
      let t0;
      if ($[0] === Symbol.for('react.memo_cache_sentinel')) {
        t0 = data.fetch('a');
        $[0] = t0;
      } else {
        t0 = $[0];
      }
      const value = use(t0);
      return <span>{value}</span>;
    }
    function App() {
      return (
        <Suspense fallback="Loading">
          <Child />
        </Suspense>
      );
    }
    serverRender(<App />);
    const span = container.querySelector('span');
    data.isServer = false;
    await act(() => {
      ReactDOMClient.hydrateRoot(container, <App />);
    });
    await data.resolveAll();
    expect(data.requests).toEqual(['a']);
    expect(container.querySelector('span')).toBe(span);
  });

  // @gate enableSuspendedMemoReuse
  it('keeps useId stable through a suspended hydration', async () => {
    const data = setupData();
    const ids = [];
    function Child({id}) {
      const reactId = useId();
      const p = useMemo(() => data.fetch(id), [id]);
      const value = use(p);
      const secondId = useId();
      ids.push([reactId, secondId]);
      return (
        <span id={reactId} data-second-id={secondId}>
          {value}
        </span>
      );
    }
    function App() {
      return (
        <Suspense fallback="Loading">
          <div>
            <Child id="a" />
          </div>
        </Suspense>
      );
    }
    serverRender(<App />);
    const span = container.querySelector('span');
    const serverId = span.id;
    const secondId = span.getAttribute('data-second-id');
    expect(serverId).not.toBe('');
    expect(secondId).not.toBe(serverId);

    data.isServer = false;
    await act(() => {
      ReactDOMClient.hydrateRoot(container, <App />);
    });
    await data.resolveAll();
    expect(data.requests).toEqual(['a']);
    expect(container.querySelector('span')).toBe(span);
    expect(span.id).toBe(serverId);
    expect(ids.length).toBeGreaterThan(0);
    ids.forEach(pair => expect(pair).toEqual([serverId, secondId]));
  });

  // @gate enableSuspendedMemoReuse
  it('client renders a boundary that mismatches after a suspended hydration', async () => {
    const data = setupData();
    const recoverable = [];
    function Child({id}) {
      const p = useMemo(() => data.fetch(id), [id]);
      const value = use(p);
      return <span>{(data.isServer ? 'server ' : 'client ') + value}</span>;
    }
    function App() {
      return (
        <Suspense fallback="Loading">
          <Child id="a" />
        </Suspense>
      );
    }
    serverRender(<App />);
    expect(container.textContent).toBe('server a');

    data.isServer = false;
    await act(() => {
      ReactDOMClient.hydrateRoot(container, <App />, {
        onRecoverableError(error) {
          recoverable.push(error.message);
        },
      });
    });
    expect(data.requests).toEqual(['a']);
    await data.resolveAll();
    // Hydration fails on the text, and the boundary renders on the client
    // with the promise of the hydration attempt.
    await data.resolveAll();
    expect(container.textContent).toBe('client a');
    expect(recoverable.length).toBeGreaterThan(0);
    expect(data.requests).toEqual(['a']);
  });

  // @gate enableSuspendedMemoReuse
  it('client renders a boundary that errors after a suspended hydration', async () => {
    const data = setupData();
    let shouldThrow = false;
    function Child({id}) {
      const p = useMemo(() => data.fetch(id), [id]);
      const value = use(p);
      if (shouldThrow) {
        shouldThrow = false;
        throw new Error('hydration error');
      }
      return <span>{value}</span>;
    }
    function App() {
      return (
        <Suspense fallback="Loading">
          <Child id="a" />
        </Suspense>
      );
    }
    serverRender(<App />);

    data.isServer = false;
    await act(() => {
      ReactDOMClient.hydrateRoot(container, <App />, {
        onRecoverableError() {},
      });
    });
    expect(data.requests).toEqual(['a']);
    shouldThrow = true;
    await data.resolveAll();
    expect(container.textContent).toBe('a');
    expect(data.requests).toEqual(['a']);
  });

  function renderToPipeable(element) {
    return new Promise((resolve, reject) => {
      const writable = new Stream.PassThrough();
      writable.setEncoding('utf8');
      let html = '';
      writable.on('data', chunk => (html += chunk));
      writable.on('end', () => resolve(html));
      writable.on('error', reject);
      const {pipe} = ReactDOMFizzServer.renderToPipeableStream(element, {
        onAllReady() {
          pipe(writable);
        },
        onError: reject,
      });
    });
  }

  // @gate enableSuspendedMemoReuse
  it('Fizz runs a useMemo factory once for a component that suspends', async () => {
    let calls = 0;
    let resolve;
    function Child() {
      const p = useMemo(() => {
        calls++;
        return new Promise(r => {
          resolve = () => r('hello');
        });
      }, []);
      return <span>{use(p)}</span>;
    }
    const result = renderToPipeable(
      <Suspense fallback="Loading">
        <Child />
      </Suspense>,
    );
    await new Promise(r => setImmediate(r));
    resolve();
    const html = await result;
    expect(html).toContain('hello');
    expect(calls).toBe(1);
  });

  it('Fizz reuses a promise that a parent created', async () => {
    let calls = 0;
    let resolve;
    function Child({promise}) {
      return <span>{use(promise)}</span>;
    }
    function Parent() {
      const p = useMemo(() => {
        calls++;
        return new Promise(r => {
          resolve = () => r('hello');
        });
      }, []);
      return <Child promise={p} />;
    }
    const result = renderToPipeable(
      <Suspense fallback="Loading">
        <Parent />
      </Suspense>,
    );
    await new Promise(r => setImmediate(r));
    resolve();
    const html = await result;
    expect(html).toContain('hello');
    expect(calls).toBe(1);
  });

  // TODO: Remove this test when throwing a promise to suspend is no longer
  // supported (it's deprecated in favor of `use`).
  // @gate enableSuspendedMemoReuse
  it('Fizz reuses a promise from useMemo that a component throws directly', async () => {
    let calls = 0;
    let done = false;
    let resolve;
    function Child() {
      const p = useMemo(() => {
        calls++;
        return new Promise(r => {
          resolve = () => {
            done = true;
            r();
          };
        });
      }, []);
      if (!done) {
        throw p;
      }
      return <span>hello</span>;
    }
    const result = renderToPipeable(
      <Suspense fallback="Loading">
        <Child />
      </Suspense>,
    );
    await new Promise(r => setImmediate(r));
    resolve();
    const html = await result;
    expect(html).toContain('hello');
    expect(calls).toBe(1);
  });

  // @gate enableSuspendedMemoReuse
  it('Fizz reuses the compiler memo cache of a component that suspends', async () => {
    let calls = 0;
    let resolve;
    function Child() {
      const $ = c(2);
      let t0;
      if ($[0] === Symbol.for('react.memo_cache_sentinel')) {
        calls++;
        t0 = new Promise(r => {
          resolve = () => r('hello');
        });
        $[0] = t0;
      } else {
        t0 = $[0];
      }
      return <span>{use(t0)}</span>;
    }
    const result = renderToPipeable(
      <Suspense fallback="Loading">
        <Child />
      </Suspense>,
    );
    await new Promise(r => setImmediate(r));
    resolve();
    const html = await result;
    expect(html).toContain('hello');
    expect(calls).toBe(1);
  });

  // @gate enableSuspendedMemoReuse
  it('Fizz reuses useRef and useState initializers of a component that suspends', async () => {
    let refInits = 0;
    let stateInits = 0;
    let resolve;
    const promise = new Promise(r => {
      resolve = () => r('hello');
    });
    function Child() {
      const ref = useRef(null);
      if (ref.current === null) {
        refInits++;
        ref.current = {};
      }
      const [state] = useState(() => {
        stateInits++;
        return 'state';
      });
      return (
        <span>
          {use(promise)}
          {state}
        </span>
      );
    }
    const result = renderToPipeable(
      <Suspense fallback="Loading">
        <Child />
      </Suspense>,
    );
    await new Promise(r => setImmediate(r));
    resolve();
    const html = await result;
    expect(html).toContain('hello');
    expect(refInits).toBe(1);
    expect(stateInits).toBe(1);
  });

  // @gate enableSuspendedMemoReuse
  it('Fizz keeps useState state across suspended retries', async () => {
    const states = [];
    let resolve;
    const promise = new Promise(r => {
      resolve = () => r('hello');
    });
    function Child() {
      const [state] = useState(() => ({id: states.length}));
      states.push(state);
      return (
        <span>
          {use(promise)}
          {state.id}
        </span>
      );
    }
    const result = renderToPipeable(
      <Suspense fallback="Loading">
        <Child />
      </Suspense>,
    );
    await new Promise(r => setImmediate(r));
    resolve();
    const html = await result;
    expect(html).toContain('hello');
    expect(states.length).toBe(2);
    expect(states[1]).toBe(states[0]);
  });

  it('Fizz renders a component that does not suspend', async () => {
    function Child() {
      const [state] = useState('a');
      return <span>{state}</span>;
    }
    const html = await renderToPipeable(
      <Suspense fallback="Loading">
        <Child />
      </Suspense>,
    );
    expect(html).toContain('<span>a</span>');
  });
});
