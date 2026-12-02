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

let React;
let ReactNoop;
let Scheduler;
let act;
let assertLog;
let use;
let useMemo;
let useState;
let useCallback;
let useMemoCache;
let Suspense;
let pendingTextRequests;
let MemoCacheSentinel;

describe('ReactSuspendedMountHookReuse', () => {
  beforeEach(() => {
    jest.resetModules();

    React = require('react');
    ReactNoop = require('react-noop-renderer');
    Scheduler = require('scheduler');
    const InternalTestUtils = require('internal-test-utils');
    act = InternalTestUtils.act;
    assertLog = InternalTestUtils.assertLog;
    use = React.use;
    useMemo = React.useMemo;
    useState = React.useState;
    useCallback = React.useCallback;
    useMemoCache = require('react/compiler-runtime').c;
    Suspense = React.Suspense;
    MemoCacheSentinel = Symbol.for('react.memo_cache_sentinel');
    pendingTextRequests = new Map();
  });

  function resolveTextRequests(text) {
    const requests = pendingTextRequests.get(text);
    if (requests !== undefined) {
      pendingTextRequests.delete(text);
      requests.forEach(resolve => resolve(text));
    }
  }

  function getAsyncText(text) {
    Scheduler.log(`Async text requested [${text}]`);
    return new Promise(resolve => {
      const requests = pendingTextRequests.get(text);
      if (requests !== undefined) {
        requests.push(resolve);
        pendingTextRequests.set(text, requests);
      } else {
        pendingTextRequests.set(text, [resolve]);
      }
    });
  }

  function Text({text}) {
    Scheduler.log(text);
    return text;
  }

  function AsyncText({text}) {
    const promise = useMemo(() => getAsyncText(text), [text]);
    return <Text text={use(promise)} />;
  }

  // Shape of React Compiler output for AsyncText.
  function CompiledAsyncText(t0) {
    const $ = useMemoCache(4);
    const {text} = t0;
    let t1;
    if ($[0] !== text) {
      t1 = getAsyncText(text);
      $[0] = text;
      $[1] = t1;
    } else {
      t1 = $[1];
    }
    const asyncText = use(t1);
    let t2;
    if ($[2] !== asyncText) {
      t2 = <Text text={asyncText} />;
      $[2] = asyncText;
      $[3] = t2;
    } else {
      t2 = $[3];
    }
    return t2;
  }

  function boundary(children) {
    return (
      <Suspense fallback={<Text text="Loading..." />}>{children}</Suspense>
    );
  }

  // @gate enableSuspendedMountHookReuse
  it('reuses useMemo from a mount that suspended under Suspense', async () => {
    const root = ReactNoop.createRoot();
    await act(() => root.render(boundary(<AsyncText text="Hello" />)));
    assertLog(['Async text requested [Hello]', 'Loading...']);

    await act(() => resolveTextRequests('Hello'));
    assertLog(['Hello']);
    expect(root).toMatchRenderedOutput('Hello');
  });

  // @gate enableSuspendedMountHookReuse
  it('keeps a useCallback setter working after the mount commits', async () => {
    let inc;
    function App() {
      const [count, setCount] = useState(0);
      inc = useCallback(() => setCount(c => c + 1), []);
      const promise = useMemo(() => getAsyncText('A'), []);
      return <Text text={use(promise) + count} />;
    }

    const root = ReactNoop.createRoot();
    await act(() => root.render(boundary(<App />)));
    assertLog(['Async text requested [A]', 'Loading...']);
    await act(() => resolveTextRequests('A'));
    assertLog(['A0']);

    await act(() => inc());
    assertLog(['A1']);
    expect(root).toMatchRenderedOutput('A1');
  });

  // @gate enableSuspendedMountHookReuse
  it('compiled: reuses the memo cache when a mount suspends', async () => {
    const root = ReactNoop.createRoot();
    await act(() => root.render(boundary(<CompiledAsyncText text="A" />)));
    assertLog(['Async text requested [A]', 'Loading...']);

    await act(() => resolveTextRequests('A'));
    assertLog(['A']);
    expect(root).toMatchRenderedOutput('A');
  });

  // @gate enableSuspendedMountHookReuse
  it('compiled: reuses a sentinel-guarded memo cache value when a mount suspends', async () => {
    // React Compiler output for:
    //   const promise = useMemo(() => getAsyncText('World'), []);
    //   return <div>Hello {use(promise)}</div>;
    function App() {
      const $ = useMemoCache(3);
      let t0;
      if ($[0] === MemoCacheSentinel) {
        t0 = getAsyncText('World');
        $[0] = t0;
      } else {
        t0 = $[0];
      }
      const text = use(t0);
      let t1;
      if ($[1] !== text) {
        t1 = <div>Hello {text}</div>;
        $[1] = text;
        $[2] = t1;
      } else {
        t1 = $[2];
      }
      return t1;
    }

    const root = ReactNoop.createRoot();
    await act(() => root.render(boundary(<App />)));
    assertLog(['Async text requested [World]', 'Loading...']);
    expect(root).toMatchRenderedOutput('Loading...');

    await act(() => resolveTextRequests('World'));
    assertLog([]);
    expect(root).toMatchRenderedOutput(<div>Hello World</div>);
  });

  // @gate enableSuspendedMountHookReuse
  it('compiled: a memoized setter still works after the suspended mount commits', async () => {
    let inc;
    function App(t0) {
      const $ = useMemoCache(4);
      const {text} = t0;
      const [count, setCount] = useState(0);
      let t1;
      if ($[0] === MemoCacheSentinel) {
        t1 = () => setCount(c => c + 1);
        $[0] = t1;
      } else {
        t1 = $[0];
      }
      inc = t1;
      let t2;
      if ($[1] !== text) {
        t2 = getAsyncText(text);
        $[1] = text;
        $[2] = t2;
      } else {
        t2 = $[2];
      }
      return <Text text={use(t2) + count} />;
    }

    const root = ReactNoop.createRoot();
    await act(() => root.render(boundary(<App text="A" />)));
    assertLog(['Async text requested [A]', 'Loading...']);
    await act(() => resolveTextRequests('A'));
    assertLog(['A0']);

    await act(() => inc());
    assertLog(['A1']);
    expect(root).toMatchRenderedOutput('A1');
  });

  // @gate enableSuspendedMountHookReuse
  it('reuses a compiler memo cache value when a mount suspends', async () => {
    function App() {
      const $ = useMemoCache(1);
      let t0;
      if ($[0] === MemoCacheSentinel) {
        t0 = getAsyncText('World');
        $[0] = t0;
      } else {
        t0 = $[0];
      }
      return <Text text={use(t0)} />;
    }

    const root = ReactNoop.createRoot();
    await act(() => root.render(boundary(<App />)));
    assertLog(['Async text requested [World]', 'Loading...']);

    await act(() => resolveTextRequests('World'));
    assertLog(['World']);
    expect(root).toMatchRenderedOutput('World');
  });

  // @gate enableSuspendedMountHookReuse
  it('reuses useId from a suspended mount', async () => {
    const useId = React.useId;
    let idOnFirstAttempt = null;
    let idAfterResolve = null;

    function App() {
      const id = useId();
      if (idOnFirstAttempt === null) {
        idOnFirstAttempt = id;
      } else {
        idAfterResolve = id;
      }
      const promise = useMemo(() => getAsyncText('Id'), []);
      return <Text text={use(promise) + id} />;
    }

    const root = ReactNoop.createRoot();
    await act(() => root.render(boundary(<App />)));
    assertLog(['Async text requested [Id]', 'Loading...']);
    expect(idOnFirstAttempt).not.toBe(null);

    await act(() => resolveTextRequests('Id'));
    assertLog(['Id' + idOnFirstAttempt]);
    expect(idAfterResolve).toBe(idOnFirstAttempt);
    expect(root).toMatchRenderedOutput('Id' + idOnFirstAttempt);
  });

  // @gate enableSuspendedMountHookReuse
  it('reuses useRef across a suspended mount', async () => {
    const useRef = React.useRef;
    let refOnFirstAttempt = null;
    let refAfterResolve = null;

    function App() {
      const ref = useRef(null);
      if (refOnFirstAttempt === null) {
        refOnFirstAttempt = ref;
        ref.current = 'from-suspend';
      } else {
        refAfterResolve = ref;
      }
      const promise = useMemo(() => getAsyncText('Ref'), []);
      return <Text text={use(promise) + ':' + ref.current} />;
    }

    const root = ReactNoop.createRoot();
    await act(() => root.render(boundary(<App />)));
    assertLog(['Async text requested [Ref]', 'Loading...']);

    await act(() => resolveTextRequests('Ref'));
    assertLog(['Ref:from-suspend']);
    expect(refAfterResolve).toBe(refOnFirstAttempt);
    expect(root).toMatchRenderedOutput('Ref:from-suspend');
  });
});
