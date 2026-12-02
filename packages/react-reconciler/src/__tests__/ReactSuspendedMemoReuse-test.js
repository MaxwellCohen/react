/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @emails react-core
 */

'use strict';

let React;
let ReactNoop;
let Scheduler;
let act;
let c;
let use;
let useState;
let useId;
let useMemo;
let useCallback;
let useEffect;
let useLayoutEffect;
let useReducer;
let useRef;
let assertConsoleErrorDev;
let Suspense;
let StrictMode;
let startTransition;
let pendingTextRequests;
let assertLog;

// When a mount suspends into a Suspense fallback, the boundary keeps the fibers
// of that component and of the function components mounting above it. While
// the fallback is on screen, the next mount at the same position is the same
// component instance: it keeps its state, refs, memoized values and ids.
describe('ReactSuspendedMemoReuse', () => {
  beforeEach(() => {
    jest.resetModules();

    React = require('react');
    ReactNoop = require('react-noop-renderer');
    Scheduler = require('scheduler');
    act = require('internal-test-utils').act;
    c = require('react/compiler-runtime').c;
    use = React.use;
    useState = React.useState;
    useId = React.useId;
    useMemo = React.useMemo;
    useCallback = React.useCallback;
    useEffect = React.useEffect;
    useLayoutEffect = React.useLayoutEffect;
    useReducer = React.useReducer;
    useRef = React.useRef;
    Suspense = React.Suspense;
    StrictMode = React.StrictMode;
    startTransition = React.startTransition;

    const InternalTestUtils = require('internal-test-utils');
    assertLog = InternalTestUtils.assertLog;
    assertConsoleErrorDev = InternalTestUtils.assertConsoleErrorDev;

    pendingTextRequests = new Map();
  });

  function resolveTextRequests(text) {
    const requests = pendingTextRequests.get(text);
    if (requests !== undefined) {
      pendingTextRequests.delete(text);
      requests.forEach(request => request.resolve(text));
    }
  }

  function rejectTextRequests(text, error) {
    const requests = pendingTextRequests.get(text);
    if (requests !== undefined) {
      pendingTextRequests.delete(text);
      requests.forEach(request => request.reject(error));
    }
  }

  function getAsyncText(text) {
    // getAsyncText is completely uncached — it performs a new async operation
    // every time it's called. A test that logs a single request for a text
    // shows that the promise of the first attempt was reused.
    Scheduler.log(`Async text requested [${text}]`);
    return new Promise((resolve, reject) => {
      const requests = pendingTextRequests.get(text);
      if (requests !== undefined) {
        requests.push({resolve, reject});
        pendingTextRequests.set(text, requests);
      } else {
        pendingTextRequests.set(text, [{resolve, reject}]);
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
    const $ = c(4);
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

  // ---------------------------------------------------------------------------
  // Mount
  // ---------------------------------------------------------------------------

  // @gate enableSuspendedMemoReuse
  it('reuses a useMemo promise when a mount suspends into a fallback', async () => {
    const root = ReactNoop.createRoot();
    await act(() => {
      root.render(
        boundary(
          <div>
            <AsyncText text="Hello" />
          </div>,
        ),
      );
    });
    assertLog(['Async text requested [Hello]', 'Loading...']);
    expect(root).toMatchRenderedOutput('Loading...');

    await act(() => resolveTextRequests('Hello'));
    // The promise of the first attempt is reused, so there is no new request.
    assertLog(['Hello']);
    expect(root).toMatchRenderedOutput(<div>Hello</div>);
  });

  // @gate enableSuspendedMemoReuse
  it('makes a new request when deps change before the mount commits', async () => {
    const root = ReactNoop.createRoot();
    await act(() => root.render(boundary(<AsyncText text="A" />)));
    assertLog(['Async text requested [A]', 'Loading...']);

    await act(() => root.render(boundary(<AsyncText text="B" />)));
    assertLog(['Async text requested [B]', 'Loading...']);

    // The data of the request that is no longer wanted is never shown.
    await act(() => resolveTextRequests('A'));
    assertLog([]);
    expect(root).toMatchRenderedOutput('Loading...');

    await act(() => resolveTextRequests('B'));
    assertLog(['B']);
    expect(root).toMatchRenderedOutput('B');
  });

  // @gate enableSuspendedMemoReuse
  it('reuses a promise created by a parent of the component that suspends', async () => {
    function Child({promise}) {
      return <Text text={use(promise)} />;
    }
    function Parent({text}) {
      const promise = useMemo(() => getAsyncText(text), [text]);
      return (
        <div>
          <Child promise={promise} />
        </div>
      );
    }

    const root = ReactNoop.createRoot();
    await act(() => root.render(boundary(<Parent text="Hello" />)));
    assertLog(['Async text requested [Hello]', 'Loading...']);

    await act(() => resolveTextRequests('Hello'));
    assertLog(['Hello']);
    expect(root).toMatchRenderedOutput(<div>Hello</div>);
  });

  // @gate enableSuspendedMemoReuse
  it('reuses the promises of siblings that resolve in reverse order', async () => {
    const root = ReactNoop.createRoot();
    await act(() => {
      root.render(
        boundary(
          <>
            <AsyncText text="A" />
            <AsyncText text="B" />
            <AsyncText text="C" />
          </>,
        ),
      );
    });
    assertLog([
      'Async text requested [A]',
      'Loading...',
      // The siblings are prerendered after the fallback commits.
      'Async text requested [B]',
      'Async text requested [C]',
    ]);

    await act(() => resolveTextRequests('C'));
    assertLog([]);
    await act(() => resolveTextRequests('B'));
    assertLog([]);
    await act(() => resolveTextRequests('A'));
    assertLog(['A', 'B', 'C']);
    expect(root).toMatchRenderedOutput('ABC');
  });

  // @gate enableSuspendedMemoReuse
  it('does not exchange values between a fallback and content of the same component type', async () => {
    const root = ReactNoop.createRoot();
    await act(() => {
      root.render(
        <Suspense fallback={<Text text="Loading outer..." />}>
          <Suspense fallback={<AsyncText text="Same" />}>
            <AsyncText text="Same" />
          </Suspense>
        </Suspense>,
      );
    });
    // The deps are equal, but these are two components, so two requests.
    assertLog([
      'Async text requested [Same]',
      'Async text requested [Same]',
      'Loading outer...',
      // The inner boundary is new in every attempt of the outer one, so its
      // content is requested again.
      'Async text requested [Same]',
    ]);
    expect(root).toMatchRenderedOutput('Loading outer...');

    await act(() => resolveTextRequests('Same'));
    // The fallback reuses its own promise, and the content does not get it.
    assertLog(['Async text requested [Same]', 'Same']);
    expect(root).toMatchRenderedOutput('Same');

    await act(() => resolveTextRequests('Same'));
    assertLog(['Same']);
    expect(root).toMatchRenderedOutput('Same');
  });

  // @gate enableSuspendedMemoReuse
  it('makes a new request when content is removed and mounted again after it committed', async () => {
    const tree = show => boundary(show ? <AsyncText text="A" /> : null);

    const root = ReactNoop.createRoot();
    await act(() => root.render(tree(true)));
    assertLog(['Async text requested [A]', 'Loading...']);
    await act(() => resolveTextRequests('A'));
    assertLog(['A']);

    await act(() => root.render(tree(false)));
    assertLog([]);
    await act(() => root.render(tree(true)));
    // Nothing is saved once the content commits, so this is a new mount.
    assertLog(['Async text requested [A]', 'Loading...']);
    await act(() => resolveTextRequests('A'));
    assertLog(['A']);
    expect(root).toMatchRenderedOutput('A');
  });

  // @gate enableSuspendedMemoReuse
  it('does not reuse what a Transition that was given up saved in a visible boundary', async () => {
    const tree = (first, second) =>
      boundary([
        first ? <AsyncText key="first" text="B" /> : null,
        second ? <AsyncText key="second" text="A" /> : null,
      ]);

    const root = ReactNoop.createRoot();
    await act(() => root.render(tree(false, false)));
    assertLog([]);

    // The Transition suspends and stays on the previous screen.
    await act(() => startTransition(() => root.render(tree(false, true))));
    assertLog(['Async text requested [A]', 'Loading...']);
    expect(root).toMatchRenderedOutput(null);
    // It is given up.
    await act(() => root.render(tree(false, false)));
    assertLog([]);

    // A later mount of A, behind another component that suspends first, makes
    // its own request.
    await act(() => root.render(tree(true, true)));
    assertLog([
      'Async text requested [B]',
      'Loading...',
      'Async text requested [A]',
    ]);
    await act(() => resolveTextRequests('B'));
    assertLog(['B']);
    await act(() => resolveTextRequests('A'));
    assertLog(['B', 'A']);
    expect(root).toMatchRenderedOutput('BA');
  });

  // ---------------------------------------------------------------------------
  // What is reused
  // ---------------------------------------------------------------------------

  // @gate enableSuspendedMemoReuse
  it('keeps the useId and the useCallback of a mount across attempts', async () => {
    const ids = [];
    const callbacks = [];
    function App() {
      ids.push(useId());
      callbacks.push(useCallback(() => {}, []));
      return <AsyncText text="Hello" />;
    }

    const root = ReactNoop.createRoot();
    await act(() => root.render(boundary(<App />)));
    assertLog(['Async text requested [Hello]', 'Loading...']);
    await act(() => resolveTextRequests('Hello'));
    assertLog(['Hello']);

    expect(ids.length).toBeGreaterThan(1);
    ids.forEach(id => expect(id).toBe(ids[0]));
    callbacks.forEach(callback => expect(callback).toBe(callbacks[0]));
  });

  // @gate enableSuspendedMemoReuse
  it('keeps the state and the memoized values of a mount that suspended', async () => {
    function App() {
      const [state] = useState(() => {
        Scheduler.log('Init state');
        return 'State';
      });
      const memo = useMemo(() => {
        Scheduler.log('Compute memo');
        return 'Memo';
      }, []);
      const promise = useMemo(() => getAsyncText('A'), []);
      return <Text text={state + memo + use(promise)} />;
    }

    const root = ReactNoop.createRoot();
    await act(() => root.render(boundary(<App />)));
    // The content is rendered again after the fallback commits. It is the
    // same component instance, so nothing is initialized again.
    assertLog([
      'Init state',
      'Compute memo',
      'Async text requested [A]',
      'Loading...',
    ]);

    await act(() => resolveTextRequests('A'));
    assertLog(['StateMemoA']);
    expect(root).toMatchRenderedOutput('StateMemoA');
  });

  // A memoized function closes over the state setters and refs of the render
  // that created it. They have to be the ones of the component that commits.
  // @gate enableSuspendedMemoReuse
  it('state setters, dispatch and refs in memoized functions work after the mount commits', async () => {
    let increment;
    let add;
    let readRef;
    function App() {
      const [count, setCount] = useState(0);
      const [sum, dispatch] = useReducer((s, a) => s + a, 10);
      const ref = useRef('initial');
      increment = useCallback(() => setCount(n => n + 1), []);
      add = useCallback(a => dispatch(a), []);
      readRef = useCallback(() => ref.current, []);
      const promise = useMemo(() => getAsyncText('A'), []);
      const text = use(promise);
      ref.current = 'rendered';
      return <Text text={text + count + ':' + sum} />;
    }

    const root = ReactNoop.createRoot();
    await act(() => root.render(boundary(<App />)));
    assertLog(['Async text requested [A]', 'Loading...']);
    await act(() => resolveTextRequests('A'));
    assertLog(['A0:10']);

    await act(() => {
      increment();
      add(5);
    });
    assertLog(['A1:15']);
    expect(readRef()).toBe('rendered');
    expect(root).toMatchRenderedOutput('A1:15');
  });

  // @gate enableSuspendedMemoReuse
  it('compiled: an event handler in the memo cache works after the mount commits', async () => {
    let increment;
    function App() {
      const $ = c(1);
      const [count, setCount] = useState(0);
      let t0;
      if ($[0] === Symbol.for('react.memo_cache_sentinel')) {
        t0 = () => setCount(n => n + 1);
        $[0] = t0;
      } else {
        t0 = $[0];
      }
      increment = t0;
      const promise = useMemo(() => getAsyncText('A'), []);
      return <Text text={use(promise) + count} />;
    }

    const root = ReactNoop.createRoot();
    await act(() => root.render(boundary(<App />)));
    assertLog(['Async text requested [A]', 'Loading...']);
    await act(() => resolveTextRequests('A'));
    assertLog(['A0']);

    await act(() => increment());
    assertLog(['A1']);
    expect(root).toMatchRenderedOutput('A1');
  });

  // @gate enableSuspendedMemoReuse
  it('mounts from scratch if it does not get to the use that suspended it', async () => {
    function App({load}) {
      const [state] = useState(() => {
        Scheduler.log('Init state');
        return 'State';
      });
      const promise = useMemo(() => getAsyncText('A'), []);
      const text = load ? use(promise) : 'Skipped';
      const [after] = useState('After');
      return <Text text={state + text + after} />;
    }
    // AsyncText keeps the fallback on screen while App renders again.
    const tree = load =>
      boundary(
        <>
          <App load={load} />
          <AsyncText text="B" />
        </>,
      );

    const root = ReactNoop.createRoot();
    await act(() => root.render(tree(true)));
    assertLog([
      'Init state',
      'Async text requested [A]',
      'Loading...',
      'Async text requested [B]',
    ]);

    // App renders a hook that it did not get to before.
    await act(() => root.render(tree(false)));
    assertLog([
      'Init state',
      'Async text requested [A]',
      'StateSkippedAfter',
      'Loading...',
      // The content is rendered again after the fallback commits.
      'StateSkippedAfter',
    ]);

    await act(() => resolveTextRequests('B'));
    assertLog(['StateSkippedAfter', 'B']);
    expect(root).toMatchRenderedOutput('StateSkippedAfterB');
  });

  // @gate enableSuspendedMemoReuse
  it('mounts from scratch if it suspended inside of a hook', async () => {
    let resolved = false;
    let resolve;
    const promise = new Promise(r => (resolve = r));
    function read() {
      if (!resolved) {
        Scheduler.log('Suspend!');
        throw promise;
      }
      return 'Read';
    }
    function App() {
      const [state] = useState('State');
      // The hook does not have a value when this throws.
      const value = useMemo(() => read(), []);
      // AsyncText is what needs the feature for this to load at all.
      return (
        <>
          <Text text={state + value} />
          <AsyncText text="A" />
        </>
      );
    }

    const root = ReactNoop.createRoot();
    await act(() => root.render(boundary(<App />)));
    assertLog(['Suspend!', 'Loading...', 'Suspend!']);

    await act(() => {
      resolved = true;
      resolve();
    });
    assertLog(['StateRead', 'Async text requested [A]']);
    await act(() => resolveTextRequests('A'));
    assertLog(['StateRead', 'A']);
    expect(root).toMatchRenderedOutput('StateReadA');
  });

  // @gate enableSuspendedMemoReuse
  it('does not warn about the order of hooks after a mount that suspended commits', async () => {
    let setCount;
    function App() {
      const promise = useMemo(() => getAsyncText('A'), []);
      const text = use(promise);
      const [count, _setCount] = useState(0);
      setCount = _setCount;
      useEffect(() => {}, []);
      return <Text text={text + count} />;
    }

    const root = ReactNoop.createRoot();
    await act(() => root.render(<StrictMode>{boundary(<App />)}</StrictMode>));
    assertLog(['Async text requested [A]', 'Loading...']);
    await act(() => resolveTextRequests('A'));
    assertLog(['A0']);
    await act(() => setCount(1));
    assertLog(['A1']);
    expect(root).toMatchRenderedOutput('A1');
  });

  // @gate enableSuspendedMemoReuse
  it('does not warn about the order of hooks after suspending on several promises', async () => {
    const Context = React.createContext('C');
    let resolveA;
    let resolveB;
    const promiseA = new Promise(resolve => (resolveA = resolve));
    const promiseB = new Promise(resolve => (resolveB = resolve));
    function App({x}) {
      const [state] = useState('S');
      const a = use(promiseA);
      const context = React.useContext(Context);
      const b = use(promiseB);
      const d = use(useMemo(() => getAsyncText('D'), []));
      return <Text text={state + a + context + b + d + x} />;
    }

    const root = ReactNoop.createRoot();
    await act(() => root.render(boundary(<App x={1} />)));
    assertLog(['Loading...']);
    await act(() => resolveA('A'));
    assertLog([]);
    await act(() => resolveB('B'));
    assertLog(['Async text requested [D]']);
    await act(() => resolveTextRequests('D'));
    assertLog(['SACBD1']);

    await act(() => root.render(boundary(<App x={2} />)));
    assertLog(['SACBD2']);
    expect(root).toMatchRenderedOutput('SACBD2');
  });

  // A Transition that renders behind a fallback may never commit, so what it
  // does to state must not show up in the render that reveals the content.
  // @gate enableSuspendedMemoReuse
  it('a Transition that does not commit does not change the state of a suspended mount', async () => {
    function App({x}) {
      const [prev, setPrev] = useState(x);
      const [changes, setChanges] = useState(0);
      if (prev !== x) {
        setPrev(x);
        setChanges(changes + 1);
      }
      const promise = useMemo(() => getAsyncText('A'), []);
      return <Text text={use(promise) + x + ':' + changes} />;
    }
    function Never() {
      use(useMemo(() => new Promise(() => {}), []));
      return null;
    }

    const root = ReactNoop.createRoot();
    await act(() => root.render(boundary(<App x={1} />)));
    assertLog(['Async text requested [A]', 'Loading...']);

    // This Transition suspends outside of the boundary and stays pending.
    await act(() =>
      startTransition(() =>
        root.render(
          <>
            {boundary(<App x={2} />)}
            <Never />
          </>,
        ),
      ),
    );
    // It mounts its own App, which is not kept.
    assertLog([
      'Async text requested [A]',
      'Loading...',
      'Async text requested [A]',
      'Loading...',
    ]);

    await act(() => resolveTextRequests('A'));
    assertLog([
      'Async text requested [A]',
      'Loading...',
      // The retry of the boundary reveals the App that was kept.
      'A1:0',
      // The Transition renders it as an update, and is still pending.
      'A2:1',
    ]);
    expect(root).toMatchRenderedOutput('A1:0');
  });

  // @gate enableSuspendedMemoReuse
  it('applies a state update that was made while the mount was suspended', async () => {
    let setCount;
    function App() {
      const [count, _setCount] = useState(0);
      setCount = _setCount;
      const promise = useMemo(() => getAsyncText('A'), []);
      return <Text text={use(promise) + count} />;
    }

    const root = ReactNoop.createRoot();
    await act(() => root.render(boundary(<App />)));
    assertLog(['Async text requested [A]', 'Loading...']);

    await act(() => setCount(7));
    assertConsoleErrorDev([
      "Can't perform a React state update on a component that hasn't mounted yet. " +
        'This indicates that you have a side-effect in your render function that ' +
        'asynchronously tries to update the component. Move this work to useEffect instead.\n' +
        '    in App (at **)',
    ]);
    assertLog([]);

    await act(() => resolveTextRequests('A'));
    assertLog(['A7']);
    expect(root).toMatchRenderedOutput('A7');
  });

  // @gate enableSuspendedMemoReuse
  it('runs effects once after the commit and cleans them up on unmount', async () => {
    function App() {
      const promise = useMemo(() => getAsyncText('A'), []);
      useLayoutEffect(() => {
        Scheduler.log('Mount layout effect');
        return () => Scheduler.log('Unmount layout effect');
      }, []);
      useEffect(() => {
        Scheduler.log('Mount effect');
        return () => Scheduler.log('Unmount effect');
      }, []);
      return <Text text={use(promise)} />;
    }

    const root = ReactNoop.createRoot();
    await act(() => root.render(boundary(<App />)));
    assertLog(['Async text requested [A]', 'Loading...']);
    await act(() => resolveTextRequests('A'));
    assertLog(['A', 'Mount layout effect', 'Mount effect']);

    await act(() => root.render(null));
    assertLog(['Unmount layout effect', 'Unmount effect']);
  });

  // @gate enableSuspendedMemoReuse
  it('supports React.memo and forwardRef components', async () => {
    const Memo = React.memo(AsyncText);
    const Forward = React.forwardRef(function Forward({text}, ref) {
      const promise = useMemo(() => getAsyncText(text), [text]);
      return <span ref={ref}>{use(promise)}</span>;
    });
    const MemoForward = React.memo(Forward);
    const ref = React.createRef();

    const root = ReactNoop.createRoot();
    await act(() => {
      root.render(
        boundary(
          <>
            <Memo text="A" />
            <Forward text="B" />
            <MemoForward text="C" ref={ref} />
          </>,
        ),
      );
    });
    assertLog([
      'Async text requested [A]',
      'Loading...',
      'Async text requested [B]',
      'Async text requested [C]',
    ]);

    await act(() => {
      resolveTextRequests('A');
      resolveTextRequests('B');
      resolveTextRequests('C');
    });
    assertLog(['A']);
    expect(root).toMatchRenderedOutput(
      <>
        A<span>B</span>
        <span>C</span>
      </>,
    );
    expect(ref.current).not.toBe(null);
  });

  // @gate enableSuspendedMemoReuse
  it('makes no requests after the first attempt in StrictMode', async () => {
    const root = ReactNoop.createRoot();
    await act(() => {
      root.render(<StrictMode>{boundary(<AsyncText text="A" />)}</StrictMode>);
    });
    assertLog(['Async text requested [A]', 'Loading...']);

    await act(() => resolveTextRequests('A'));
    assertLog(['A']);
    expect(root).toMatchRenderedOutput('A');
  });

  // @gate enableSuspendedMemoReuse
  it('reports an error that a hook throws after the mount resumes', async () => {
    class ErrorBoundary extends React.Component {
      state = {error: null};
      static getDerivedStateFromError(error) {
        return {error};
      }
      render() {
        if (this.state.error !== null) {
          return <Text text={'Caught: ' + this.state.error.message} />;
        }
        return this.props.children;
      }
    }
    let shouldThrow = true;
    function App() {
      const promise = useMemo(() => getAsyncText('A'), []);
      const text = use(promise);
      // When this throws, the hook is left without a value.
      const value = useMemo(() => {
        if (shouldThrow) {
          shouldThrow = false;
          throw new Error('Oops');
        }
        return 'Value';
      }, [text]);
      return <Text text={text + value} />;
    }

    const root = ReactNoop.createRoot({onCaughtError() {}});
    await act(() => {
      root.render(<ErrorBoundary>{boundary(<App />)}</ErrorBoundary>);
    });
    assertLog(['Async text requested [A]', 'Loading...']);

    // React renders again to recover from the error, and this time it works.
    await act(() => resolveTextRequests('A'));
    assertLog(['Caught: Oops', 'AValue']);
    assertConsoleErrorDev([
      'Error: There was an error during concurrent rendering but React was able to recover by instead synchronously rendering the entire root.' +
        '\n    in <stack>',
    ]);
    expect(root).toMatchRenderedOutput('AValue');
  });

  // @gate enableSuspendedMemoReuse
  it('does not warn about the order of hooks of a mount that suspended by throwing a promise', async () => {
    const Context = React.createContext('Context');
    let resolved = false;
    let resolve;
    const promise = new Promise(r => (resolve = r));
    function App() {
      const context = React.useContext(Context);
      if (!resolved) {
        Scheduler.log('Suspend!');
        throw promise;
      }
      const [state] = useState('State');
      return (
        <>
          <Text text={context + state} />
          <AsyncText text="A" />
        </>
      );
    }

    const root = ReactNoop.createRoot();
    await act(() => root.render(boundary(<App />)));
    assertLog(['Suspend!', 'Loading...', 'Suspend!']);
    await act(() => {
      resolved = true;
      resolve();
    });
    assertLog(['ContextState', 'Async text requested [A]']);
    await act(() => resolveTextRequests('A'));
    assertLog(['ContextState', 'A']);
    expect(root).toMatchRenderedOutput('ContextStateA');
  });

  // @gate enableSuspendedMemoReuse
  it('requests once when the promise rejects and an error boundary catches it', async () => {
    class ErrorBoundary extends React.Component {
      state = {error: null};
      static getDerivedStateFromError(error) {
        return {error};
      }
      render() {
        if (this.state.error !== null) {
          return <Text text={'Caught: ' + this.state.error.message} />;
        }
        return this.props.children;
      }
    }
    const errorBoundary = React.createRef();

    const root = ReactNoop.createRoot({onCaughtError() {}});
    await act(() => {
      root.render(
        <ErrorBoundary ref={errorBoundary}>
          {boundary(<AsyncText text="A" />)}
        </ErrorBoundary>,
      );
    });
    assertLog(['Async text requested [A]', 'Loading...']);

    await act(() => rejectTextRequests('A', new Error('Oops')));
    // React renders once more before it gives the error to the boundary.
    assertLog(['Caught: Oops', 'Caught: Oops']);
    expect(root).toMatchRenderedOutput('Caught: Oops');

    // Trying again does not get the rejected promise back.
    await act(() => errorBoundary.current.setState({error: null}));
    assertLog(['Async text requested [A]', 'Loading...']);
    await act(() => resolveTextRequests('A'));
    assertLog(['A']);
    expect(root).toMatchRenderedOutput('A');
  });

  // ---------------------------------------------------------------------------
  // React Compiler memo cache
  // ---------------------------------------------------------------------------

  // @gate enableSuspendedMemoReuse
  it('compiled: reuses the memo cache when a mount suspends', async () => {
    const root = ReactNoop.createRoot();
    await act(() => root.render(boundary(<CompiledAsyncText text="A" />)));
    assertLog(['Async text requested [A]', 'Loading...']);

    await act(() => resolveTextRequests('A'));
    assertLog(['A']);
    expect(root).toMatchRenderedOutput('A');
  });

  // @gate enableSuspendedMemoReuse
  it('compiled: reuses a sentinel-guarded memo cache value when a mount suspends', async () => {
    // React Compiler output for:
    //   const promise = useMemo(() => getAsyncText('World'), []);
    //   return <div>Hello {use(promise)}</div>;
    function App() {
      const $ = c(3);
      let t0;
      if ($[0] === Symbol.for('react.memo_cache_sentinel')) {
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
});
