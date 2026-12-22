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
let useDeferredValue;
let Suspense;
let Activity;
let StrictMode;
let startTransition;
let pendingTextRequests;
let assertLog;
let waitFor;
let assertConsoleErrorDev;

// When a component suspends, the hooks of that render (and of the function
// components above it) are saved. The next render of the same component at the
// same position reuses useMemo, useCallback and React Compiler memo cache
// values whose deps are equal. A mount also continues from the useState and
// useId of the attempt that suspended. A reused value is never one the render
// would not have computed itself.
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
    useDeferredValue = React.useDeferredValue;
    Suspense = React.Suspense;
    Activity = React.Activity;
    StrictMode = React.StrictMode;
    startTransition = React.startTransition;

    const InternalTestUtils = require('internal-test-utils');
    assertLog = InternalTestUtils.assertLog;
    waitFor = InternalTestUtils.waitFor;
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

  it('retries an unfinished useMemo that threw a promise', async () => {
    let resolve;
    let ready = false;
    const promise = new Promise(r => {
      resolve = r;
    });
    function Child() {
      return useMemo(() => {
        if (!ready) {
          throw promise;
        }
        return 'Hello';
      }, []);
    }
    const root = ReactNoop.createRoot();
    await act(() => root.render(boundary(<Child />)));
    assertLog(['Loading...']);
    expect(root).toMatchRenderedOutput('Loading...');
    await act(() => {
      ready = true;
      resolve();
    });
    expect(root).toMatchRenderedOutput('Hello');
  });

  // @gate enableSuspendedMemoReuse
  it('reuses a useMemo promise when a Transition mounts without a boundary', async () => {
    const root = ReactNoop.createRoot();
    await act(() => {
      startTransition(() => root.render(<AsyncText text="Hello" />));
    });
    assertLog(['Async text requested [Hello]']);
    expect(root).toMatchRenderedOutput(null);

    await act(() => resolveTextRequests('Hello'));
    assertLog(['Hello']);
    expect(root).toMatchRenderedOutput('Hello');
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
  it('only computes again the useMemo whose deps changed', async () => {
    function App({a, b}) {
      const memoA = useMemo(() => {
        Scheduler.log('Compute ' + a);
        return a;
      }, [a]);
      const promise = useMemo(() => getAsyncText(b), [b]);
      return <Text text={memoA + use(promise)} />;
    }

    const root = ReactNoop.createRoot();
    await act(() => root.render(boundary(<App a="A" b="B" />)));
    assertLog(['Compute A', 'Async text requested [B]', 'Loading...']);

    await act(() => root.render(boundary(<App a="A" b="C" />)));
    assertLog(['Async text requested [C]', 'Loading...']);

    await act(() => root.render(boundary(<App a="D" b="C" />)));
    assertLog(['Compute D', 'Loading...']);

    await act(() => resolveTextRequests('C'));
    assertLog(['DC']);
    expect(root).toMatchRenderedOutput('DC');
  });

  // @gate enableSuspendedMemoReuse || enableResumingInterruptedRenders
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

  // @gate enableResumingInterruptedRenders && enableSuspendedMemoReuse
  it('keeps the parent and replays the hooks of the child that suspended', async () => {
    let increment;
    function Parent() {
      Scheduler.log('Parent');
      return <Child />;
    }
    function Child() {
      const [n, setN] = useState(0);
      const bump = useCallback(() => setN(value => value + 1), []);
      if (increment === undefined) increment = bump;
      expect(bump).toBe(increment);
      const promise = useMemo(() => getAsyncText('A'), []);
      return <Text text={use(promise) + n} />;
    }

    const root = ReactNoop.createRoot();
    await act(() => root.render(boundary(<Parent />)));
    assertLog(['Parent', 'Async text requested [A]', 'Loading...']);
    expect(root).toMatchRenderedOutput('Loading...');

    await act(() => resolveTextRequests('A'));
    assertLog(['A0']);
    expect(root).toMatchRenderedOutput('A0');

    // Dispatch through the callback captured before the fallback committed.
    await act(() => increment());
    assertLog(['A1']);
    expect(root).toMatchRenderedOutput('A1');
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
  it('requests the content of an inner boundary once while the outer boundary is suspended', async () => {
    const root = ReactNoop.createRoot();
    await act(() => {
      root.render(
        <Suspense fallback={<Text text="Loading outer..." />}>
          <AsyncText text="Outer" />
          <Suspense fallback={<Text text="Loading inner..." />}>
            <AsyncText text="Inner" />
          </Suspense>
        </Suspense>,
      );
    });
    assertLog([
      'Async text requested [Outer]',
      'Loading outer...',
      'Async text requested [Inner]',
      'Loading inner...',
    ]);
    expect(root).toMatchRenderedOutput('Loading outer...');

    // The inner boundary is new again in this render. Its content still gets
    // the promise of the render that was thrown away.
    await act(() => resolveTextRequests('Outer'));
    assertLog(['Outer', 'Loading inner...']);
    expect(root).toMatchRenderedOutput('OuterLoading inner...');

    await act(() => resolveTextRequests('Inner'));
    assertLog(['Inner']);
    expect(root).toMatchRenderedOutput('OuterInner');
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
    ]);
    expect(root).toMatchRenderedOutput('Loading outer...');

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
      // Suspend here so the parent bailout can't skip the identity check.
      const promise = useMemo(() => getAsyncText('Hello'), []);
      return <Text text={use(promise)} />;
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
  it('reuses useState and useMemo from the mount that suspended', async () => {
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

  // @gate enableSuspendedMemoReuse
  it('state setters work after the mount commits', async () => {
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
    await act(() => resolveTextRequests('A'));
    assertLog(['A0']);

    await act(() => setCount(1));
    assertLog(['A1']);
    expect(root).toMatchRenderedOutput('A1');
  });

  // @gate enableSuspendedMemoReuse
  it('a useCallback that closes over a setter still works after commit', async () => {
    let inc;
    function App() {
      const [count, setCount] = useState(0);
      inc = useCallback(() => setCount(x => x + 1), []);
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

  // @gate enableSuspendedMemoReuse
  it('applies a state update made by a reused setter while the mount is suspended', async () => {
    let inc;
    function App() {
      const [count, setCount] = useState(0);
      inc = useCallback(() => setCount(x => x + 1), []);
      const promise = useMemo(() => getAsyncText('A'), []);
      return <Text text={use(promise) + count} />;
    }

    const root = ReactNoop.createRoot();
    await act(() => root.render(boundary(<App />)));
    assertLog(['Async text requested [A]', 'Loading...']);

    await act(() => inc());
    assertConsoleErrorDev([
      "Can't perform a React state update on a component that hasn't mounted yet. " +
        'This indicates that you have a side-effect in your render function that ' +
        'asynchronously tries to update the component. Move this work to useEffect instead.\n' +
        '    in App (at **)',
    ]);

    await act(() => resolveTextRequests('A'));
    // The promise is reused and the update is applied in the same render.
    assertLog(['A1']);
    expect(root).toMatchRenderedOutput('A1');

    // The update is applied once.
    await act(() => inc());
    assertLog(['A2']);
    expect(root).toMatchRenderedOutput('A2');
  });

  // @gate enableSuspendedMemoReuse
  it('applies a state update made when the memoized promise resolves', async () => {
    function App() {
      const [status, setStatus] = useState('pending');
      const promise = useMemo(
        () =>
          getAsyncText('A').then(text => {
            setStatus('done');
            return text;
          }),
        [],
      );
      return <Text text={use(promise) + ':' + status} />;
    }

    const root = ReactNoop.createRoot();
    await act(() => root.render(boundary(<App />)));
    assertLog(['Async text requested [A]', 'Loading...']);

    await act(() => resolveTextRequests('A'));
    assertConsoleErrorDev([
      "Can't perform a React state update on a component that hasn't mounted yet. " +
        'This indicates that you have a side-effect in your render function that ' +
        'asynchronously tries to update the component. Move this work to useEffect instead.\n' +
        '    in App (at **)',
    ]);
    assertLog(['A:done']);
    expect(root).toMatchRenderedOutput('A:done');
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

    await act(() => {
      root.render(<StrictMode>{boundary(<AsyncText text="B" />)}</StrictMode>);
    });
    assertLog(['Async text requested [B]', 'Loading...']);
    await act(() => resolveTextRequests('B'));
    assertLog(['B']);
    expect(root).toMatchRenderedOutput('B');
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
  // Transitions
  // ---------------------------------------------------------------------------

  // @gate enableSuspendedMemoReuse
  it('keeps the promise of a Transition without a boundary across an unrelated urgent commit', async () => {
    let setLabel;
    function Label() {
      const [label, _setLabel] = useState('');
      setLabel = _setLabel;
      return <Text text={'Label' + label} />;
    }

    const root = ReactNoop.createRoot();
    await act(() => root.render(<Label />));
    assertLog(['Label']);

    // There is no boundary, so the Transition suspends without committing.
    await act(() => {
      startTransition(() => {
        root.render(
          <>
            <Label />
            <AsyncText text="A" />
          </>,
        );
      });
    });
    assertLog(['Label', 'Async text requested [A]']);

    // The urgent update commits. The Transition starts again and does not
    // request A again.
    await act(() => setLabel('!'));
    assertLog(['Label!', 'Label!']);
    expect(root).toMatchRenderedOutput('Label!');

    await act(() => resolveTextRequests('A'));
    assertLog(
      gate(flags => flags.enableResumingInterruptedRenders)
        ? ['A']
        : ['Label!', 'A'],
    );
    expect(root).toMatchRenderedOutput('Label!A');
  });

  // @gate enableSuspendedMemoReuse
  it('keeps the promise of a Transition that mounts into a visible boundary across an urgent update inside that boundary', async () => {
    let setLabel;
    let setPage;
    function Shell() {
      const [label, _setLabel] = useState('');
      const [page, _setPage] = useState(null);
      setLabel = _setLabel;
      setPage = _setPage;
      return boundary(
        <>
          <Text text={'Label' + label} />
          {page !== null ? <AsyncText text={page} /> : null}
        </>,
      );
    }

    const root = ReactNoop.createRoot();
    await act(() => root.render(<Shell />));
    assertLog(['Label']);

    await act(() => startTransition(() => setPage('A')));
    assertLog(['Label', 'Async text requested [A]', 'Loading...']);
    expect(root).toMatchRenderedOutput('Label');

    // The boundary commits the urgent update, not its fallback and not the
    // content of the Transition, so what the Transition saved is kept.
    await act(() => setLabel('!'));
    assertLog(['Label!', 'Label!', 'Loading...']);
    expect(root).toMatchRenderedOutput('Label!');

    await act(() => resolveTextRequests('A'));
    assertLog(
      gate(flags => flags.enableResumingInterruptedRenders)
        ? ['A']
        : ['Label!', 'A'],
    );
    expect(root).toMatchRenderedOutput('Label!A');
  });

  // @gate enableSuspendedMemoReuse
  it('keeps the promise of a Transition when a different Transition commits', async () => {
    let setX;
    let setY;
    function X() {
      const [text, _setX] = useState('A');
      setX = _setX;
      return <AsyncText text={text} />;
    }
    function Y() {
      const [text, _setY] = useState('C');
      setY = _setY;
      return <AsyncText text={text} />;
    }

    const root = ReactNoop.createRoot();
    await act(() => {
      root.render(
        <>
          <Suspense fallback={<Text text="Loading X..." />}>
            <X />
          </Suspense>
          <Suspense fallback={<Text text="Loading Y..." />}>
            <Y />
          </Suspense>
        </>,
      );
    });
    assertLog([
      'Async text requested [A]',
      'Loading X...',
      'Async text requested [C]',
      'Loading Y...',
    ]);
    await act(() => {
      resolveTextRequests('A');
      resolveTextRequests('C');
    });
    assertLog(['A', 'C']);

    await act(() => startTransition(() => setX('B')));
    assertLog(['Async text requested [B]', 'Loading X...']);
    await act(() => startTransition(() => setY('D')));
    // X renders again here. It does not request B again.
    assertLog(['Loading X...', 'Async text requested [D]', 'Loading Y...']);
    expect(root).toMatchRenderedOutput('AC');

    // The Transition of Y commits. The Transition of X is still suspended.
    await act(() => resolveTextRequests('D'));
    assertLog(['D', 'Loading X...']);
    expect(root).toMatchRenderedOutput('AD');

    await act(() => resolveTextRequests('B'));
    assertLog(['B']);
    expect(root).toMatchRenderedOutput('BD');
  });

  // An urgent update renders the content behind a fallback with the committed
  // props while a Transition renders it with new ones. Each render must still
  // find the promise it created, though the other saved over it.
  [
    ['useMemo', AsyncText],
    ['compiled', CompiledAsyncText],
  ].forEach(([name, Row]) => {
    // @gate enableSuspendedMemoReuse
    it(`${name}: an urgent render and a Transition behind the same fallback keep their own promises`, async () => {
      let setCount;
      function App({text}) {
        const [count, _setCount] = useState(0);
        setCount = _setCount;
        return (
          <>
            <Text text={'Count ' + count} />
            {boundary(<Row text={text} />)}
          </>
        );
      }

      const root = ReactNoop.createRoot();
      await act(() => root.render(<App text="A" />));
      assertLog(['Count 0', 'Async text requested [A]', 'Loading...']);

      await act(async () => {
        startTransition(() => root.render(<App text="B" />));
        await waitFor(['Count 0', 'Async text requested [B]', 'Loading...']);
        // Renders A again behind the fallback without requesting it again.
        ReactNoop.flushSync(() => setCount(1));
        assertLog(['Count 1', 'Loading...']);
      });
      // The Transition renders B again without requesting it again.
      assertLog(['Count 1', 'Loading...']);
      expect(root).toMatchRenderedOutput('Count 1Loading...');

      await act(() => resolveTextRequests('B'));
      assertLog(['B']);
      expect(root).toMatchRenderedOutput('Count 1B');
    });

    // @gate enableSuspendedMemoReuse
    it(`${name}: a Transition waiting on data keeps its promise when an urgent update restarts it`, async () => {
      let setCount;
      function App({text}) {
        const [count, _setCount] = useState(0);
        setCount = _setCount;
        return (
          <>
            <Text text={'Count ' + count} />
            {boundary(<Row text={text} />)}
          </>
        );
      }

      const root = ReactNoop.createRoot();
      await act(() => root.render(<App text="A" />));
      assertLog(['Count 0', 'Async text requested [A]', 'Loading...']);
      await act(() => resolveTextRequests('A'));
      assertLog(['A']);

      await act(async () => {
        startTransition(() => root.render(<App text="B" />));
        // B waits on its data in place instead of showing the fallback.
        await waitFor(['Count 0', 'Async text requested [B]']);
        ReactNoop.flushSync(() => setCount(1));
        // The compiled Row keeps its element, so only the other Text logs.
        assertLog(name === 'compiled' ? ['Count 1'] : ['Count 1', 'A']);
      });
      // The restarted Transition does not request B again.
      assertLog(['Count 1', 'Loading...']);
      expect(root).toMatchRenderedOutput('Count 1A');

      await act(() => resolveTextRequests('B'));
      assertLog(['B']);
      expect(root).toMatchRenderedOutput('Count 1B');
    });

    // @gate enableSuspendedMemoReuse
    it(`${name}: newer Transitions do not request again what an earlier one is waiting for`, async () => {
      let setText;
      let setCount;
      function App() {
        const [text, _setText] = useState('A');
        const [count, _setCount] = useState(0);
        setText = _setText;
        setCount = _setCount;
        return (
          <>
            {'Count ' + count}
            {boundary(<Row text={text} />)}
          </>
        );
      }

      const root = ReactNoop.createRoot();
      await act(() => root.render(<App />));
      assertLog(['Async text requested [A]', 'Loading...']);
      await act(() => resolveTextRequests('A'));
      assertLog(['A']);

      await act(() => startTransition(() => setText('B')));
      assertLog(['Async text requested [B]', 'Loading...']);
      for (let i = 1; i <= 3; i++) {
        // Each one gets its own lane and entangles with the ones before it.
        await act(() =>
          startTransition(() => {
            setText('B');
            setCount(i);
          }),
        );
        assertLog(['Loading...']);
        expect(root).toMatchRenderedOutput('Count 0A');
      }
      // New data still makes a new request.
      await act(() => startTransition(() => setText('C')));
      assertLog(['Async text requested [C]', 'Loading...']);

      await act(() => resolveTextRequests('C'));
      assertLog(['C']);
      expect(root).toMatchRenderedOutput('Count 3C');
    });

    // @gate enableSuspendedMemoReuse
    it(`${name}: entangled Transitions that wait on data keep their promise when an urgent update restarts them`, async () => {
      let setText;
      let setUrgent;
      function App() {
        const [text, _setText] = useState('A');
        setText = _setText;
        return <Row text={text} />;
      }
      function Urgent() {
        const [count, setCount] = useState(0);
        setUrgent = setCount;
        return <Text text={'Urgent ' + count} />;
      }

      const root = ReactNoop.createRoot();
      await act(() =>
        root.render(
          <>
            <Urgent />
            {boundary(<App />)}
          </>,
        ),
      );
      assertLog(['Urgent 0', 'Async text requested [A]', 'Loading...']);
      await act(() => resolveTextRequests('A'));
      assertLog(['A']);

      await act(async () => {
        startTransition(() => setText('X'));
        await null;
        startTransition(() => setText('B'));
        await waitFor(['Async text requested [B]']);
        ReactNoop.flushSync(() => setUrgent(1));
        assertLog(['Urgent 1']);
      });
      // The restarted render does not request B again.
      assertLog(['Loading...']);

      await act(() => resolveTextRequests('B'));
      assertLog(['B']);
      expect(root).toMatchRenderedOutput('Urgent 1B');
    });
  });

  // ---------------------------------------------------------------------------
  // Updates
  // ---------------------------------------------------------------------------

  // @gate enableSuspendedMemoReuse
  it('reuses a useMemo promise when an update suspends into a fallback', async () => {
    const root = ReactNoop.createRoot();
    await act(() => root.render(boundary(<AsyncText text="A" />)));
    assertLog(['Async text requested [A]', 'Loading...']);
    await act(() => resolveTextRequests('A'));
    assertLog(['A']);

    await act(() => root.render(boundary(<AsyncText text="B" />)));
    assertLog(['Async text requested [B]', 'Loading...']);
    expect(root).toMatchRenderedOutput('Loading...');

    await act(() => resolveTextRequests('B'));
    assertLog(['B']);
    expect(root).toMatchRenderedOutput('B');
  });

  // @gate enableSuspendedMemoReuse
  it('applies a state update made while an update is suspended', async () => {
    let setCount;
    function App({text}) {
      const [count, _setCount] = useState(0);
      setCount = _setCount;
      const promise = useMemo(() => getAsyncText(text), [text]);
      return <Text text={use(promise) + count} />;
    }

    const root = ReactNoop.createRoot();
    await act(() => root.render(boundary(<App text="A" />)));
    assertLog(['Async text requested [A]', 'Loading...']);
    await act(() => resolveTextRequests('A'));
    assertLog(['A0']);

    await act(() => root.render(boundary(<App text="B" />)));
    assertLog(['Async text requested [B]', 'Loading...']);
    await act(() => setCount(1));
    assertLog([]);

    await act(() => resolveTextRequests('B'));
    assertLog(['B1']);
    expect(root).toMatchRenderedOutput('B1');
  });

  // @gate enableSuspendedMemoReuse || enableResumingInterruptedRenders
  it('reuses a promise created above the boundary when a Transition update suspends', async () => {
    function Child({promise}) {
      return <Text text={use(promise)} />;
    }
    function Parent({text}) {
      const promise = useMemo(() => getAsyncText(text), [text]);
      return boundary(<Child promise={promise} />);
    }

    const root = ReactNoop.createRoot();
    await act(() => root.render(<Parent text="A" />));
    assertLog(['Async text requested [A]', 'Loading...']);
    await act(() => resolveTextRequests('A'));
    assertLog(['A']);

    await act(() => startTransition(() => root.render(<Parent text="B" />)));
    assertLog(['Async text requested [B]', 'Loading...']);
    expect(root).toMatchRenderedOutput('A');

    await act(() => resolveTextRequests('B'));
    assertLog(['B']);
    expect(root).toMatchRenderedOutput('B');
  });

  // @gate enableSuspendedMemoReuse
  it('makes a new request for B after A -> B (suspended) -> A commits -> B', async () => {
    const root = ReactNoop.createRoot();
    await act(() => root.render(boundary(<AsyncText text="A" />)));
    assertLog(['Async text requested [A]', 'Loading...']);
    await act(() => resolveTextRequests('A'));
    assertLog(['A']);

    // Start showing B, then go back to A before B loads.
    await act(() => root.render(boundary(<AsyncText text="B" />)));
    assertLog(['Async text requested [B]', 'Loading...']);
    await act(() => root.render(boundary(<AsyncText text="A" />)));
    // A is still the committed value, so it is not requested again.
    assertLog(['A']);
    expect(root).toMatchRenderedOutput('A');

    // The request that was given up finishes. Nothing uses it.
    await act(() => resolveTextRequests('B'));
    assertLog([]);

    // Showing B again later is a new request.
    await act(() => root.render(boundary(<AsyncText text="B" />)));
    assertLog(['Async text requested [B]', 'Loading...']);
    expect(root).toMatchRenderedOutput('Loading...');
    await act(() => resolveTextRequests('B'));
    assertLog(['B']);
    expect(root).toMatchRenderedOutput('B');
  });

  // @gate enableSuspendedMemoReuse
  it('makes a new request for B after a Transition to B is given up and started again', async () => {
    const root = ReactNoop.createRoot();
    await act(() => root.render(boundary(<AsyncText text="A" />)));
    assertLog(['Async text requested [A]', 'Loading...']);
    await act(() => resolveTextRequests('A'));
    assertLog(['A']);

    await act(() => {
      startTransition(() => root.render(boundary(<AsyncText text="B" />)));
    });
    assertLog(['Async text requested [B]', 'Loading...']);
    expect(root).toMatchRenderedOutput('A');

    // Going back to A commits the lanes of the Transition.
    await act(() => root.render(boundary(<AsyncText text="A" />)));
    assertLog(['A']);
    await act(() => resolveTextRequests('B'));
    assertLog([]);

    await act(() => {
      startTransition(() => root.render(boundary(<AsyncText text="B" />)));
    });
    assertLog(['Async text requested [B]', 'Loading...']);
    await act(() => resolveTextRequests('B'));
    assertLog(['B']);
    expect(root).toMatchRenderedOutput('B');
  });

  // @gate enableSuspendedMemoReuse
  it('makes a new request for B after a deferred update to B is given up', async () => {
    function App({text}) {
      const deferredText = useDeferredValue(text);
      return (
        <>
          <Text text={text} />
          {boundary(<AsyncText text={deferredText} />)}
        </>
      );
    }

    const root = ReactNoop.createRoot();
    await act(() => root.render(<App text="A" />));
    assertLog(['A', 'Async text requested [A]', 'Loading...']);
    await act(() => resolveTextRequests('A'));
    assertLog(['A']);

    // The deferred render of B suspends and stays on the old screen.
    await act(() => root.render(<App text="B" />));
    assertLog(['B', 'A', 'B', 'Async text requested [B]', 'Loading...']);
    expect(root).toMatchRenderedOutput('BA');

    await act(() => root.render(<App text="A" />));
    assertLog(['A', 'A']);
    expect(root).toMatchRenderedOutput('AA');
    await act(() => resolveTextRequests('B'));
    assertLog([]);

    await act(() => root.render(<App text="B" />));
    assertLog(['B', 'A', 'B', 'Async text requested [B]', 'Loading...']);
    await act(() => resolveTextRequests('B'));
    assertLog(
      gate(flags => flags.enableResumingInterruptedRenders)
        ? ['B']
        : ['B', 'B'],
    );
    expect(root).toMatchRenderedOutput('BB');
  });

  // @gate enableSuspendedMemoReuse
  it('makes a new request for B after an idle update to B is given up', async () => {
    const root = ReactNoop.createRoot();
    await act(() => root.render(boundary(<AsyncText text="A" />)));
    assertLog(['Async text requested [A]', 'Loading...']);
    await act(() => resolveTextRequests('A'));
    assertLog(['A']);

    await act(() => {
      ReactNoop.idleUpdates(() => {
        root.render(boundary(<AsyncText text="B" />));
      });
    });
    assertLog(['Async text requested [B]', 'Loading...']);

    await act(() => root.render(boundary(<AsyncText text="A" />)));
    assertLog(['A']);
    expect(root).toMatchRenderedOutput('A');
    await act(() => resolveTextRequests('B'));
    assertLog([]);

    await act(() => root.render(boundary(<AsyncText text="B" />)));
    assertLog(['Async text requested [B]', 'Loading...']);
    await act(() => resolveTextRequests('B'));
    assertLog(['B']);
    expect(root).toMatchRenderedOutput('B');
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

  // @gate enableSuspendedMemoReuse
  it('compiled: a memoized setter still works after an update that suspended commits', async () => {
    // React Compiler output for:
    //   const [count, setCount] = useState(0);
    //   const inc = () => setCount(x => x + 1);
    //   const promise = useMemo(() => getAsyncText(text), [text]);
    //   return <Text text={use(promise) + count} onClick={inc} />;
    let inc;
    function App(t0) {
      const $ = c(4);
      const {text} = t0;
      const [count, setCount] = useState(0);
      let t1;
      if ($[0] === Symbol.for('react.memo_cache_sentinel')) {
        t1 = () => setCount(x => x + 1);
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

    await act(() => root.render(boundary(<App text="B" />)));
    assertLog(['Async text requested [B]', 'Loading...']);
    await act(() => root.render(boundary(<App text="B" />)));
    assertLog(['Loading...']);
    await act(() => resolveTextRequests('B'));
    assertLog(['B0']);

    await act(() => inc());
    assertLog(['B1']);
    expect(root).toMatchRenderedOutput('B1');
  });

  // @gate enableSuspendedMemoReuse
  it('compiled: reuses the memo cache when an update suspends', async () => {
    const root = ReactNoop.createRoot();
    await act(() => root.render(boundary(<CompiledAsyncText text="A" />)));
    assertLog(['Async text requested [A]', 'Loading...']);
    await act(() => resolveTextRequests('A'));
    assertLog(['A']);

    await act(() => root.render(boundary(<CompiledAsyncText text="B" />)));
    assertLog(['Async text requested [B]', 'Loading...']);
    // The parent renders again with the same props while B is loading.
    await act(() => root.render(boundary(<CompiledAsyncText text="B" />)));
    assertLog(['Loading...']);

    await act(() => resolveTextRequests('B'));
    assertLog(['B']);
    expect(root).toMatchRenderedOutput('B');
  });

  // With enableNoCloningMemoCache the suspended render writes to the committed
  // memo cache, so A is computed again (with or without this feature).
  // @gate enableSuspendedMemoReuse && !enableNoCloningMemoCache
  it('compiled: going back to the committed props does not compute them again', async () => {
    const root = ReactNoop.createRoot();
    await act(() => root.render(boundary(<CompiledAsyncText text="A" />)));
    assertLog(['Async text requested [A]', 'Loading...']);
    await act(() => resolveTextRequests('A'));
    assertLog(['A']);

    await act(() => root.render(boundary(<CompiledAsyncText text="B" />)));
    assertLog(['Async text requested [B]', 'Loading...']);

    // This render starts from the committed memo cache, which still has A,
    // not from the one that the suspended render of B saved.
    await act(() => root.render(boundary(<CompiledAsyncText text="A" />)));
    assertLog([]);
    expect(root).toMatchRenderedOutput('A');
  });

  // @gate enableSuspendedMemoReuse
  it('compiled: an unrelated prop that changes while suspended does not cause a new request', async () => {
    // React Compiler output for:
    //   const promise = useMemo(() => getAsyncText(text), [text]);
    //   return <Text text={label + use(promise)} />;
    function App(t0) {
      const $ = c(4);
      const {text, label} = t0;
      let t1;
      if ($[0] !== text) {
        t1 = getAsyncText(text);
        $[0] = text;
        $[1] = t1;
      } else {
        t1 = $[1];
      }
      const t2 = label + use(t1);
      let t3;
      if ($[2] !== t2) {
        t3 = <Text text={t2} />;
        $[2] = t2;
        $[3] = t3;
      } else {
        t3 = $[3];
      }
      return t3;
    }

    const root = ReactNoop.createRoot();
    await act(() => root.render(boundary(<App text="A" label="1:" />)));
    assertLog(['Async text requested [A]', 'Loading...']);
    await act(() => root.render(boundary(<App text="A" label="2:" />)));
    assertLog(['Loading...']);
    await act(() => resolveTextRequests('A'));
    assertLog(['2:A']);
    expect(root).toMatchRenderedOutput('2:A');

    // The same for an update.
    await act(() => root.render(boundary(<App text="B" label="2:" />)));
    assertLog(['Async text requested [B]', 'Loading...']);
    await act(() => root.render(boundary(<App text="B" label="3:" />)));
    assertLog(['Loading...']);
    await act(() => resolveTextRequests('B'));
    assertLog(['3:B']);
    expect(root).toMatchRenderedOutput('3:B');
  });

  // @gate enableSuspendedMemoReuse
  it('keeps the promises of two Transitions that update the same component', async () => {
    let setA;
    let setB;
    function App() {
      const [a, _setA] = useState(0);
      const [b, _setB] = useState(0);
      setA = _setA;
      setB = _setB;
      const promise = useMemo(() => getAsyncText(a + '-' + b), [a, b]);
      return <Text text={use(promise)} />;
    }

    const root = ReactNoop.createRoot();
    await act(() => root.render(boundary(<App />)));
    assertLog(['Async text requested [0-0]', 'Loading...']);
    await act(() => resolveTextRequests('0-0'));
    assertLog(['0-0']);

    // The two Transitions render separately, and each one saves its own render.
    await act(() => startTransition(() => setA(1)));
    assertLog(['Async text requested [1-0]', 'Loading...']);
    await act(() => startTransition(() => setB(1)));
    assertLog(['Loading...', 'Async text requested [0-1]', 'Loading...']);
    expect(root).toMatchRenderedOutput('0-0');

    await act(() => resolveTextRequests('1-0'));
    // The first Transition commits with the promise it saved. The second one
    // now renders on top of it.
    assertLog(['1-0', 'Async text requested [1-1]', 'Loading...']);
    expect(root).toMatchRenderedOutput('1-0');

    await act(() => resolveTextRequests('1-1'));
    assertLog(['1-1']);
    expect(root).toMatchRenderedOutput('1-1');
  });

  // With enableNoCloningMemoCache the suspended render writes to the committed
  // memo cache, so the committed value is computed again.
  // @gate enableSuspendedMemoReuse && !enableNoCloningMemoCache
  it('compiled: going back to the committed state does not compute it again', async () => {
    let setId;
    function App() {
      const $ = c(2);
      const [id, _setId] = useState(0);
      setId = _setId;
      let promise;
      if ($[0] !== id) {
        promise = getAsyncText('id' + id);
        $[0] = id;
        $[1] = promise;
      } else {
        promise = $[1];
      }
      return <Text text={use(promise)} />;
    }

    const root = ReactNoop.createRoot();
    await act(() => root.render(boundary(<App />)));
    assertLog(['Async text requested [id0]', 'Loading...']);
    await act(() => resolveTextRequests('id0'));
    assertLog(['id0']);

    await act(() => startTransition(() => setId(1)));
    assertLog(['Async text requested [id1]', 'Loading...']);
    // The state is what is committed, so nothing below renders again.
    await act(() => startTransition(() => setId(0)));
    assertLog([]);
    expect(root).toMatchRenderedOutput('id0');
  });

  // @gate enableSuspendedMemoReuse && !enableNoCloningMemoCache
  it('compiled: settles after going back to the committed state while another prop changed', async () => {
    let setId;
    let setSibling;
    let setTick;
    // The tick prop makes App render in every attempt.
    function App(t0) {
      const $ = c(2);
      const [id, _setId] = useState(0);
      setId = _setId;
      let promise;
      if ($[0] !== id) {
        promise = getAsyncText('id' + id);
        $[0] = id;
        $[1] = promise;
      } else {
        promise = $[1];
      }
      return <Text text={use(promise)} />;
    }
    function Sibling() {
      const [text, setText] = useState(null);
      setSibling = setText;
      return text === null ? null : <AsyncText text={text} />;
    }
    function Parent() {
      const [tick, _setTick] = useState(0);
      setTick = _setTick;
      return (
        <>
          <App tick={tick} />
          <Sibling />
        </>
      );
    }

    const root = ReactNoop.createRoot();
    await act(() => {
      root.render(boundary(<Parent />));
    });
    assertLog(['Async text requested [id0]', 'Loading...']);
    await act(() => resolveTextRequests('id0'));
    assertLog(['id0']);

    await act(() => {
      setId(1);
      setTick(1);
      setSibling('Q');
    });
    assertLog([
      'Async text requested [id1]',
      'Loading...',
      'Async text requested [Q]',
    ]);

    // App has the state of what's committed and the prop of what suspended. The
    // compiler's cache doesn't say which of them a value is from, so it's from
    // what suspended. That's one more request, and `useMemo` doesn't make it.
    await act(() => setId(0));
    assertLog(['Async text requested [id0]']);
    expect(root).toMatchRenderedOutput('Loading...');

    await act(() => {
      resolveTextRequests('Q');
      resolveTextRequests('id0');
    });
    assertLog(['id0', 'Q']);
    expect(root).toMatchRenderedOutput('id0Q');
  });

  // @gate enableSuspendedMemoReuse && !enableNoCloningMemoCache
  it('compiled: a Transition that suspended inside a fallback keeps its request after an urgent render', async () => {
    let setId;
    let setSibling;
    let setOutside;
    let setTick;
    // The tick prop makes App render in every attempt.
    function App(t0) {
      const $ = c(2);
      const [id, _setId] = useState(0);
      setId = _setId;
      let promise;
      if ($[0] !== id) {
        promise = getAsyncText('id' + id);
        $[0] = id;
        $[1] = promise;
      } else {
        promise = $[1];
      }
      return <Text text={use(promise)} />;
    }
    function Optional({setterRef}) {
      const [text, setText] = useState(null);
      setterRef(setText);
      return text === null ? null : <AsyncText text={text} />;
    }
    function Parent() {
      const [tick, _setTick] = useState(0);
      setTick = _setTick;
      return (
        <>
          <Optional setterRef={set => (setOutside = set)} />
          <Suspense fallback={<Text text="Loading..." />}>
            <App tick={tick} />
            <Optional setterRef={set => (setSibling = set)} />
          </Suspense>
        </>
      );
    }

    const root = ReactNoop.createRoot();
    await act(() => root.render(<Parent />));
    assertLog(['Async text requested [id0]', 'Loading...']);
    await act(() => resolveTextRequests('id0'));
    assertLog(['id0']);

    // The sibling puts the boundary into its fallback.
    await act(() => setSibling('Q'));
    assertLog(['Async text requested [Q]', 'Loading...']);

    // This Transition suspends outside the boundary too, so it does not commit.
    await act(() =>
      startTransition(() => {
        setId(1);
        setOutside('X');
      }),
    );
    assertLog(['Async text requested [X]', 'Async text requested [id1]']);

    // An urgent render skips the Transition, so App has the committed state.
    await act(() => setTick(1));
    // The request for id0 is because the tick changed too. The Transition then
    // renders again without another request.
    assertLog(['id0', 'Loading...', 'Async text requested [id0]']);

    await act(() => {
      resolveTextRequests('id1');
      resolveTextRequests('Q');
      resolveTextRequests('X');
    });
    assertLog(['X', 'id1', 'Q']);
    expect(root).toMatchRenderedOutput('Xid1Q');
  });

  // @gate enableSuspendedMemoReuse && !enableNoCloningMemoCache
  it('compiled: settles when a Transition that cannot commit also renders a boundary in its fallback', async () => {
    let setText;
    let setOutside;
    function Outside() {
      const [text, _setOutside] = useState(null);
      setOutside = _setOutside;
      return text === null ? null : <AsyncText text={text} />;
    }
    function Parent() {
      const [text, _setText] = useState('A');
      setText = _setText;
      return (
        <>
          {boundary(<CompiledAsyncText text={text} />)}
          <Outside />
        </>
      );
    }

    const root = ReactNoop.createRoot();
    await act(() => root.render(<Parent />));
    assertLog(['Async text requested [A]', 'Loading...']);
    await act(() => resolveTextRequests('A'));
    assertLog(['A']);

    // The Transition suspends outside of the boundary, so it cannot commit.
    await act(() =>
      startTransition(() => {
        setText('B');
        setOutside('X');
      }),
    );
    assertLog([
      'Async text requested [B]',
      'Loading...',
      'Async text requested [X]',
    ]);

    // The urgent update shows the fallback. Both it and the Transition now
    // render the content of the boundary, each with its own saved render.
    await act(() => setText('B'));
    assertLog(['Async text requested [B]', 'Loading...']);

    await act(() => resolveTextRequests('B'));
    assertLog(['B']);
    expect(root).toMatchRenderedOutput('B');
  });

  // @gate enableSuspendedMemoReuse && !enableNoCloningMemoCache
  it('compiled: a prop going back to its committed value while another prop changes does not compute it again', async () => {
    function App(t0) {
      const $ = c(5);
      const {text, label} = t0;
      let t1;
      if ($[0] !== text) {
        t1 = getAsyncText(text);
        $[0] = text;
        $[1] = t1;
      } else {
        t1 = $[1];
      }
      const t2 = label + use(t1);
      let t3;
      if ($[2] !== t2) {
        t3 = <Text text={t2} />;
        $[2] = t2;
        $[3] = t3;
      } else {
        t3 = $[3];
      }
      return t3;
    }

    const root = ReactNoop.createRoot();
    await act(() => root.render(boundary(<App text="A" label="1:" />)));
    assertLog(['Async text requested [A]', 'Loading...']);
    await act(() => resolveTextRequests('A'));
    assertLog(['1:A']);

    await act(() => root.render(boundary(<App text="B" label="1:" />)));
    assertLog(['Async text requested [B]', 'Loading...']);

    // text has its committed value again, and the committed memo cache still
    // has the promise for it.
    await act(() => root.render(boundary(<App text="A" label="2:" />)));
    assertLog(['2:A']);
    expect(root).toMatchRenderedOutput('2:A');
  });

  // @gate enableSuspendedMemoReuse && !enableNoCloningMemoCache
  it('compiled: a prop going back to its committed value by being removed does not compute it again', async () => {
    function App(t0) {
      const $ = c(2);
      const text = t0.text === undefined ? 'A' : t0.text;
      let t1;
      if ($[0] !== text) {
        t1 = getAsyncText(text);
        $[0] = text;
        $[1] = t1;
      } else {
        t1 = $[1];
      }
      return <Text text={use(t1)} />;
    }

    const root = ReactNoop.createRoot();
    await act(() => root.render(boundary(<App />)));
    assertLog(['Async text requested [A]', 'Loading...']);
    await act(() => resolveTextRequests('A'));
    assertLog(['A']);

    await act(() => root.render(boundary(<App text="B" />)));
    assertLog(['Async text requested [B]', 'Loading...']);

    await act(() => root.render(boundary(<App />)));
    assertLog(['A']);
    expect(root).toMatchRenderedOutput('A');
  });

  // @gate enableSuspendedMemoReuse && !enableNoCloningMemoCache
  it('compiled: a removed prop that was committed as undefined does not compute it again', async () => {
    function App(t0) {
      const $ = c(2);
      const text = t0.text === undefined ? 'A' : t0.text;
      let t1;
      if ($[0] !== text) {
        t1 = getAsyncText(text);
        $[0] = text;
        $[1] = t1;
      } else {
        t1 = $[1];
      }
      return <Text text={use(t1)} />;
    }

    const root = ReactNoop.createRoot();
    await act(() => root.render(boundary(<App text={undefined} />)));
    assertLog(['Async text requested [A]', 'Loading...']);
    await act(() => resolveTextRequests('A'));
    assertLog(['A']);

    await act(() => root.render(boundary(<App text="B" />)));
    assertLog(['Async text requested [B]', 'Loading...']);

    await act(() => root.render(boundary(<App />)));
    assertLog(['A']);
    expect(root).toMatchRenderedOutput('A');
  });

  // ---------------------------------------------------------------------------
  // Activity
  // ---------------------------------------------------------------------------

  function activity(mode, children) {
    return <Activity mode={mode}>{children}</Activity>;
  }

  describe('compiled: a Transition renders again after an urgent commit', () => {
    let setId;
    let setTick;
    let onClick;

    // Shape of compiler output: the id slot is guarded by its dependency, the
    // callback slot only by the sentinel (a setter is stable).
    function App(t0) {
      const $ = c(5);
      const {id, tick} = t0;
      const [count, setCount] = useState(0);
      let t1;
      if ($[0] === Symbol.for('react.memo_cache_sentinel')) {
        t1 = () => setCount(n => n + 1);
        $[0] = t1;
      } else {
        t1 = $[0];
      }
      onClick = t1;
      let t2;
      if ($[1] !== id) {
        t2 = getAsyncText('id' + id);
        $[1] = id;
        $[2] = t2;
      } else {
        t2 = $[2];
      }
      const text = use(t2);
      return <Text text={`${text}:${tick}:${count}`} />;
    }

    function Parent() {
      const [id, _setId] = useState(1);
      const [tick, _setTick] = useState(0);
      setId = _setId;
      setTick = _setTick;
      return <App id={id} tick={tick} />;
    }

    async function mount() {
      const root = ReactNoop.createRoot();
      await act(() => root.render(boundary(<Parent />)));
      assertLog(['Async text requested [id1]', 'Loading...']);
      await act(() => resolveTextRequests('id1'));
      assertLog(['id1:0:0']);
      return root;
    }

    // @gate enableSuspendedMemoReuse && !enableNoCloningMemoCache
    it('requests once when an urgent update commits while it is pending', async () => {
      const root = await mount();

      await act(() => startTransition(() => setId(2)));
      assertLog(['Async text requested [id2]', 'Loading...']);

      // The urgent render has id 1 and commits. The Transition renders again
      // on top of it with the promise of its first render.
      await act(() => setTick(1));
      assertLog(['id1:1:0', 'Loading...']);
      expect(root).toMatchRenderedOutput('id1:1:0');

      await act(() => resolveTextRequests('id2'));
      assertLog(['id2:1:0']);
      expect(root).toMatchRenderedOutput('id2:1:0');
    });

    // @gate enableSuspendedMemoReuse && !enableNoCloningMemoCache
    it('requests once when two urgent updates commit while it is pending', async () => {
      const root = await mount();

      await act(() => startTransition(() => setId(2)));
      assertLog(['Async text requested [id2]', 'Loading...']);

      await act(() => setTick(1));
      assertLog(['id1:1:0', 'Loading...']);
      await act(() => setTick(2));
      assertLog(['id1:2:0', 'Loading...']);
      expect(root).toMatchRenderedOutput('id1:2:0');

      await act(() => resolveTextRequests('id2'));
      assertLog(['id2:2:0']);
      expect(root).toMatchRenderedOutput('id2:2:0');
    });

    // @gate enableSuspendedMemoReuse && !enableNoCloningMemoCache
    it('does not show or request stale values when the Transition is abandoned', async () => {
      const root = await mount();

      await act(() => startTransition(() => setId(2)));
      assertLog(['Async text requested [id2]', 'Loading...']);

      // The urgent update goes back to id 1, after the Transition's update.
      await act(() => {
        setId(1);
        setTick(1);
      });
      // id 1 is not requested again, and id 2 is not shown.
      assertLog(['id1:1:0']);
      expect(root).toMatchRenderedOutput('id1:1:0');

      await act(() => resolveTextRequests('id2'));
      assertLog([]);
      expect(root).toMatchRenderedOutput('id1:1:0');
    });

    // @gate enableSuspendedMemoReuse && !enableNoCloningMemoCache
    it('a callback from a sentinel slot still updates the live fiber', async () => {
      const root = await mount();

      await act(() => startTransition(() => setId(2)));
      assertLog(['Async text requested [id2]', 'Loading...']);
      await act(() => setTick(1));
      assertLog(['id1:1:0', 'Loading...']);
      await act(() => resolveTextRequests('id2'));
      assertLog(['id2:1:0']);

      await act(() => onClick());
      assertLog(['id2:1:1']);
      expect(root).toMatchRenderedOutput('id2:1:1');
    });
  });

  describe('setState during render that changes the deps of a memo', () => {
    let setId;

    // The "reset state when a prop changes" pattern: the deps of the memo
    // change in the second pass of the render.
    function Profile({id, initialSeen}) {
      const [seen, setSeen] = useState(initialSeen);
      const [gen, setGen] = useState(0);
      if (seen !== id) {
        setSeen(id);
        setGen(g => g + 1);
      }
      const promise = useMemo(() => getAsyncText(`${id}.${gen}`), [id, gen]);
      return <Text text={use(promise)} />;
    }

    function Parent({initialSeen}) {
      const [id, _setId] = useState(1);
      setId = _setId;
      return <Profile id={id} initialSeen={initialSeen} />;
    }

    // @gate enableSuspendedMemoReuse
    it('settles on update, and requests each set of deps once', async () => {
      const root = ReactNoop.createRoot();
      await act(() => root.render(boundary(<Parent initialSeen={1} />)));
      assertLog(['Async text requested [1.0]', 'Loading...']);
      await act(() => resolveTextRequests('1.0'));
      assertLog(['1.0']);

      await act(() => setId(2));
      assertLog(['Async text requested [2.0]', 'Loading...']);
      // The first pass has the deps of the committed state. When its value
      // arrives, the second pass has the deps after the state update.
      await act(() => resolveTextRequests('2.0'));
      assertLog(['Async text requested [2.1]']);
      await act(() => resolveTextRequests('2.1'));
      assertLog(['2.1']);
      expect(root).toMatchRenderedOutput('2.1');
    });

    // @gate enableSuspendedMemoReuse
    it('settles when the id changes quickly three times', async () => {
      const root = ReactNoop.createRoot();
      await act(() => root.render(boundary(<Parent initialSeen={1} />)));
      assertLog(['Async text requested [1.0]', 'Loading...']);
      await act(() => resolveTextRequests('1.0'));
      assertLog(['1.0']);

      await act(() => setId(2));
      assertLog(['Async text requested [2.0]', 'Loading...']);
      await act(() => setId(3));
      assertLog(['Async text requested [3.0]']);
      await act(() => setId(4));
      assertLog(['Async text requested [4.0]']);

      await act(() => resolveTextRequests('4.0'));
      assertLog(['Async text requested [4.1]']);
      await act(() => resolveTextRequests('4.1'));
      assertLog(['4.1']);
      expect(root).toMatchRenderedOutput('4.1');
    });

    // @gate enableSuspendedMemoReuse && !enableNoCloningMemoCache
    it('settles with compiler memo cache', async () => {
      function CProfile(t0) {
        const $ = c(3);
        const {id} = t0;
        const [seen, setSeen] = useState(1);
        const [gen, setGen] = useState(0);
        if (seen !== id) {
          setSeen(id);
          setGen(g => g + 1);
        }
        let t1;
        if ($[0] !== id || $[1] !== gen) {
          t1 = getAsyncText(`${id}.${gen}`);
          $[0] = id;
          $[1] = gen;
          $[2] = t1;
        } else {
          t1 = $[2];
        }
        return <Text text={use(t1)} />;
      }
      function CParent() {
        const [id, _setId] = useState(1);
        setId = _setId;
        return <CProfile id={id} />;
      }
      const root = ReactNoop.createRoot();
      await act(() => root.render(boundary(<CParent />)));
      assertLog(['Async text requested [1.0]', 'Loading...']);
      await act(() => resolveTextRequests('1.0'));
      assertLog(['1.0']);

      await act(() => setId(2));
      assertLog(['Async text requested [2.0]', 'Loading...']);
      await act(() => resolveTextRequests('2.0'));
      assertLog(['Async text requested [2.1]']);
      await act(() => resolveTextRequests('2.1'));
      assertLog(['2.1']);
      expect(root).toMatchRenderedOutput('2.1');
    });

    // @gate enableSuspendedMemoReuse
    it('settles on mount, where the first render updates the state', async () => {
      const root = ReactNoop.createRoot();
      await act(() => root.render(boundary(<Parent initialSeen={null} />)));
      assertLog(['Async text requested [1.0]', 'Loading...']);
      await act(() => resolveTextRequests('1.0'));
      assertLog(['Async text requested [1.1]']);
      await act(() => resolveTextRequests('1.1'));
      assertLog(['1.1']);
      expect(root).toMatchRenderedOutput('1.1');
    });
  });

  // @gate enableSuspendedMemoReuse
  it('a hidden Activity requests once while it prerenders', async () => {
    const root = ReactNoop.createRoot();
    await act(() => root.render(activity('hidden', <AsyncText text="A" />)));
    assertLog(['Async text requested [A]']);

    await act(() => resolveTextRequests('A'));
    assertLog(['A']);

    await act(() => root.render(activity('visible', <AsyncText text="A" />)));
    assertLog(['A']);
    expect(root).toMatchRenderedOutput('A');
  });

  // @gate enableSuspendedMemoReuse
  it('showing an Activity after its prerender resolved does not request again', async () => {
    const root = ReactNoop.createRoot();
    await act(() => root.render(activity('hidden', <AsyncText text="A" />)));
    assertLog(['Async text requested [A]']);
    await act(() => resolveTextRequests('A'));
    assertLog(['A']);

    await act(() => root.render(activity('visible', <AsyncText text="A" />)));
    assertLog(['A']);
    expect(root).toMatchRenderedOutput('A');
  });

  // @gate enableSuspendedMemoReuse
  it('showing an Activity while its prerender is pending does not request again', async () => {
    const root = ReactNoop.createRoot();
    await act(() => root.render(activity('hidden', <AsyncText text="A" />)));
    assertLog(['Async text requested [A]']);

    await act(() => root.render(activity('visible', <AsyncText text="A" />)));
    assertLog([]);
    expect(root).toMatchRenderedOutput(null);

    await act(() => resolveTextRequests('A'));
    assertLog(['A']);
    expect(root).toMatchRenderedOutput('A');
  });

  // @gate enableSuspendedMemoReuse
  it('showing a hidden Activity with a visible Activity inside while its prerender is pending does not request again', async () => {
    const root = ReactNoop.createRoot();
    await act(() =>
      root.render(
        activity('hidden', activity('visible', <AsyncText text="A" />)),
      ),
    );
    assertLog(['Async text requested [A]']);

    await act(() =>
      root.render(
        activity('visible', activity('visible', <AsyncText text="A" />)),
      ),
    );
    assertLog([]);
    expect(root).toMatchRenderedOutput(null);

    await act(() => resolveTextRequests('A'));
    assertLog(['A']);
    expect(root).toMatchRenderedOutput('A');
  });

  // @gate enableSuspendedMemoReuse
  it('showing an Activity with a setState while its prerender is pending does not request again', async () => {
    let setVisible;
    function App() {
      const [visible, set] = useState(false);
      setVisible = set;
      return activity(visible ? 'visible' : 'hidden', <AsyncText text="A" />);
    }
    const root = ReactNoop.createRoot();
    await act(() => root.render(<App />));
    assertLog(['Async text requested [A]']);

    await act(() => setVisible(true));
    assertLog([]);

    await act(() => resolveTextRequests('A'));
    assertLog(['A']);
    expect(root).toMatchRenderedOutput('A');
  });

  // @gate enableSuspendedMemoReuse
  it('hiding, changing the id and showing an Activity requests once per id', async () => {
    const root = ReactNoop.createRoot();
    await act(() =>
      root.render(activity('visible', boundary(<AsyncText text="A" />))),
    );
    assertLog(['Async text requested [A]', 'Loading...']);
    await act(() => resolveTextRequests('A'));
    assertLog(['A']);

    await act(() =>
      root.render(activity('hidden', boundary(<AsyncText text="B" />))),
    );
    assertLog(['Async text requested [B]', 'Loading...']);

    await act(() =>
      root.render(activity('visible', boundary(<AsyncText text="B" />))),
    );
    assertLog(['Loading...']);
    await act(() => resolveTextRequests('B'));
    assertLog(['B']);
    expect(root).toMatchRenderedOutput('B');
  });

  // @gate enableSuspendedMemoReuse
  it('hiding, changing the id and showing an Activity without a boundary requests once per id', async () => {
    const root = ReactNoop.createRoot();
    await act(() => root.render(activity('visible', <AsyncText text="A" />)));
    assertLog(['Async text requested [A]']);
    await act(() => resolveTextRequests('A'));
    assertLog(['A']);
    expect(root).toMatchRenderedOutput('A');

    await act(() => root.render(activity('hidden', <AsyncText text="B" />)));
    assertLog(['Async text requested [B]']);

    await act(() => root.render(activity('visible', <AsyncText text="B" />)));
    assertLog([]);
    await act(() => resolveTextRequests('B'));
    assertLog(['B']);
    expect(root).toMatchRenderedOutput('B');
  });

  // @gate enableSuspendedMemoReuse
  it('an Activity removed while suspended does not leak its renders', async () => {
    const root = ReactNoop.createRoot();
    await act(() => root.render(activity('hidden', <AsyncText text="A" />)));
    assertLog(['Async text requested [A]']);

    await act(() => root.render(null));
    assertLog([]);

    await act(() => root.render(activity('hidden', <AsyncText text="A" />)));
    assertLog(['Async text requested [A]']);

    // The new Activity requests once. Nothing is left from the removed one.
    await act(() => resolveTextRequests('A'));
    assertLog(['A']);
    await act(() => root.render(activity('visible', <AsyncText text="A" />)));
    assertLog(['A']);
    expect(root).toMatchRenderedOutput('A');
  });

  // @gate enableSuspendedMemoReuse
  it('keeps what a hidden Activity saves in its lane storage until it commits visible', async () => {
    const root = ReactNoop.createRoot();
    const getLaneStorage = () => {
      const state = root._fiberRoot.current.child.child.memoizedState;
      return state === null ? null : state.laneStorage;
    };
    await act(() => root.render(activity('hidden', <AsyncText text="A" />)));
    assertLog(['Async text requested [A]']);
    // Saved in the hidden Activity's own lane storage.
    expect(getLaneStorage()).not.toBe(null);

    await act(() => resolveTextRequests('A'));
    assertLog(['A']);
    await act(() => root.render(activity('visible', <AsyncText text="A" />)));
    assertLog(['A']);
    expect(getLaneStorage()).toBe(null);
  });

  // @gate enableSuspendedMemoReuse
  it('a hidden Activity with a boundary inside requests once', async () => {
    const root = ReactNoop.createRoot();
    await act(() =>
      root.render(activity('hidden', boundary(<AsyncText text="A" />))),
    );
    assertLog(['Async text requested [A]', 'Loading...']);
    await act(() => resolveTextRequests('A'));
    assertLog(['A']);

    await act(() =>
      root.render(activity('visible', boundary(<AsyncText text="A" />))),
    );
    assertLog(['A']);
    expect(root).toMatchRenderedOutput('A');
  });

  // @gate enableSuspendedMemoReuse
  it('nested hidden Activities request once', async () => {
    const tree = mode =>
      activity('hidden', activity(mode, <AsyncText text="A" />));
    const root = ReactNoop.createRoot();
    await act(() => root.render(tree('hidden')));
    assertLog(['Async text requested [A]']);
    await act(() => resolveTextRequests('A'));
    assertLog(['A']);

    await act(() =>
      root.render(
        activity('visible', activity('visible', <AsyncText text="A" />)),
      ),
    );
    assertLog(['A']);
    expect(root).toMatchRenderedOutput('A');
  });

  // @gate enableSuspendedMemoReuse
  it('a hidden Activity requests once in StrictMode', async () => {
    const root = ReactNoop.createRoot();
    await act(() =>
      root.render(
        <StrictMode>{activity('hidden', <AsyncText text="A" />)}</StrictMode>,
      ),
    );
    assertLog(['Async text requested [A]']);
    await act(() =>
      root.render(
        <StrictMode>{activity('visible', <AsyncText text="A" />)}</StrictMode>,
      ),
    );
    assertLog([]);
    await act(() => resolveTextRequests('A'));
    assertLog(['A']);
    expect(root).toMatchRenderedOutput('A');
  });

  // @gate enableSuspendedMemoReuse
  it('urgent and Transition updates in a visible Activity without a boundary still work', async () => {
    let setText;
    function App() {
      const [text, set] = useState('A');
      setText = set;
      return activity('visible', <AsyncText text={text} />);
    }
    const root = ReactNoop.createRoot();
    await act(() => startTransition(() => root.render(<App />)));
    assertLog(['Async text requested [A]']);
    await act(() => resolveTextRequests('A'));
    assertLog(['A']);
    expect(root).toMatchRenderedOutput('A');

    await act(() => startTransition(() => setText('B')));
    assertLog(['Async text requested [B]']);
    expect(root).toMatchRenderedOutput('A');
    await act(() => resolveTextRequests('B'));
    assertLog(['B']);
    expect(root).toMatchRenderedOutput('B');
  });

  // ---------------------------------------------------------------------------
  // Keys
  // ---------------------------------------------------------------------------

  // @gate enableSuspendedMemoReuse
  it('a keyed item that moves while suspended does not request again', async () => {
    function List({ids}) {
      return ids.map(id => <AsyncText key={id} text={id} />);
    }
    const root = ReactNoop.createRoot();
    await act(() => root.render(boundary(<List ids={['A', 'B']} />)));
    assertLog([
      'Async text requested [A]',
      'Loading...',
      'Async text requested [B]',
    ]);

    await act(() => root.render(boundary(<List ids={['X', 'A', 'B']} />)));
    assertLog(['Async text requested [X]', 'Loading...']);

    await act(() => {
      resolveTextRequests('A');
      resolveTextRequests('B');
      resolveTextRequests('X');
    });
    assertLog(['X', 'A', 'B']);
    expect(root).toMatchRenderedOutput('XAB');
  });

  // @gate enableSuspendedMemoReuse
  it('siblings with different keys keep their own renders when they swap places', async () => {
    function Item({id}) {
      const p = useMemo(() => getAsyncText(id), [id]);
      return <Text text={use(p)} />;
    }
    const root = ReactNoop.createRoot();
    await act(() =>
      root.render(boundary([<Item key="a" id="1" />, <Item key="b" id="2" />])),
    );
    assertLog([
      'Async text requested [1]',
      'Loading...',
      'Async text requested [2]',
    ]);
    await act(() =>
      root.render(boundary([<Item key="b" id="2" />, <Item key="a" id="1" />])),
    );
    assertLog(['Loading...']);
    await act(() => {
      resolveTextRequests('1');
      resolveTextRequests('2');
    });
    assertLog(['2', '1']);
    expect(root).toMatchRenderedOutput('21');
  });
  // ---------------------------------------------------------------------------
  // Edge cases
  // ---------------------------------------------------------------------------

  // Transition lanes are reused once they run out. A Transition that gets the
  // lane of one that is still suspended processes the same lanes but more
  // updates, so it must not show what the earlier render computed.
  // @gate enableSuspendedMemoReuse
  it('compiled: a Transition that reuses the lane of a suspended one does not show its values', async () => {
    let setText;
    function Parent() {
      const [text, _setText] = useState('A');
      setText = _setText;
      return <CompiledAsyncText text={text} />;
    }
    const counterSetters = [];
    function Counter({id}) {
      const setN = useState(0)[1];
      counterSetters[id] = setN;
      return null;
    }
    const counters = [];
    for (let i = 0; i < 16; i++) {
      counters.push(<Counter key={i} id={i} />);
    }

    const root = ReactNoop.createRoot();
    await act(() =>
      root.render(
        <>
          {boundary(<Parent />)}
          {counters}
        </>,
      ),
    );
    assertLog(['Async text requested [A]', 'Loading...']);
    await act(() => resolveTextRequests('A'));
    assertLog(['A']);

    // A Transition to B suspends and stays pending.
    await act(() => startTransition(() => setText('B')));
    assertLog(['Async text requested [B]', 'Loading...']);
    const stuckLanes = root._fiberRoot.pendingLanes;

    // Unrelated Transitions commit until one gets the lane of B again.
    let i = 0;
    let sharesLane = false;
    while (!sharesLane && i < counters.length) {
      const before = root._fiberRoot.pendingLanes;
      await act(() => {
        startTransition(() => counterSetters[i](1));
        // Read the lane before act renders it.
        sharesLane = root._fiberRoot.pendingLanes === before;
      });
      Scheduler.unstable_clearLog();
      i++;
    }
    expect(sharesLane).toBe(true);
    expect(root._fiberRoot.pendingLanes).toBe(stuckLanes);

    // A Transition to C in the lane that B is in.
    await act(() => startTransition(() => setText('C')));
    assertLog(['Async text requested [C]', 'Loading...']);
    expect(root).toMatchRenderedOutput('A');

    // B resolving pings the shared lane, which renders C and suspends again.
    await act(() => resolveTextRequests('B'));
    assertLog(['Loading...']);
    expect(root).toMatchRenderedOutput('A');
    await act(() => resolveTextRequests('C'));
    assertLog(['C']);
    expect(root).toMatchRenderedOutput('C');
  });

  // An attempt that starts from a saved cache and suspends on something new
  // saves its own copy. Retrying it does not repeat either request.
  // @gate enableSuspendedMemoReuse
  it('compiled: an attempt that reuses a saved cache and suspends again keeps both requests', async () => {
    function CompiledTwoStep(t0) {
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
      const first = use(t1);
      let t2;
      if ($[2] !== first) {
        t2 = getAsyncText(first + '2');
        $[2] = first;
        $[3] = t2;
      } else {
        t2 = $[3];
      }
      return <Text text={use(t2)} />;
    }

    const root = ReactNoop.createRoot();
    await act(() => root.render(boundary(<CompiledTwoStep text="A" />)));
    assertLog(['Async text requested [A]', 'Loading...']);

    await act(() => resolveTextRequests('A'));
    assertLog(['Async text requested [A2]']);
    expect(root).toMatchRenderedOutput('Loading...');

    await act(() => resolveTextRequests('A2'));
    assertLog(['A2']);
    expect(root).toMatchRenderedOutput('A2');
  });

  // @gate enableSuspendedMemoReuse
  it('a Suspense boundary removed while its fallback is showing does not keep its renders', async () => {
    const tree = show => (show ? boundary(<AsyncText text="A" />) : null);

    const root = ReactNoop.createRoot();
    await act(() => root.render(tree(true)));
    assertLog(['Async text requested [A]', 'Loading...']);

    await act(() => root.render(tree(false)));
    assertLog([]);

    // A new boundary is a new mount, so it requests again.
    await act(() => root.render(tree(true)));
    assertLog(['Async text requested [A]', 'Loading...']);
    await act(() => resolveTextRequests('A'));
    assertLog(['A']);
    expect(root).toMatchRenderedOutput('A');
  });

  // @gate enableSuspendedMemoReuse
  it('keeps the promise of a Transition across a flushSync that commits in between', async () => {
    let setLabel;
    function Label() {
      const [label, _setLabel] = useState('');
      setLabel = _setLabel;
      return <Text text={'Label' + label} />;
    }

    const root = ReactNoop.createRoot();
    await act(() => root.render(<Label />));
    assertLog(['Label']);

    await act(() => {
      startTransition(() => {
        root.render(
          <>
            <Label />
            <AsyncText text="A" />
          </>,
        );
      });
    });
    assertLog(['Label', 'Async text requested [A]']);

    await act(() => {
      ReactNoop.flushSync(() => setLabel('!'));
      assertLog(['Label!']);
    });
    assertLog(['Label!']);
    expect(root).toMatchRenderedOutput('Label!');

    await act(() => resolveTextRequests('A'));
    assertLog(
      gate(flags => flags.enableResumingInterruptedRenders)
        ? ['A']
        : ['Label!', 'A'],
    );
    expect(root).toMatchRenderedOutput('Label!A');
  });

  // ---------------------------------------------------------------------------
  // Stores

  // @gate enableSuspendedMemoReuse && enableStore
  it('does not reuse a memo whose store input changed between attempts', async () => {
    const id = React.unstable_createStore('A');
    function Reader() {
      return <AsyncText text={use(id)} />;
    }
    const root = ReactNoop.createRoot();
    await act(() => root.render(boundary(<Reader />)));
    assertLog(['Async text requested [A]', 'Loading...']);

    await act(() => id.set('B'));
    assertLog([]);

    await act(() => resolveTextRequests('A'));
    // It shows the value from before the write first, as it's still pending.
    assertLog(['A', 'Async text requested [B]', 'Loading...']);
    expect(root).toMatchRenderedOutput('A');
    await act(() => resolveTextRequests('B'));
    assertLog(['B']);
    expect(root).toMatchRenderedOutput('B');
  });

  // @gate enableSuspendedMemoReuse && enableStore
  it('reuses a memo when an unrelated store changes between attempts', async () => {
    const id = React.unstable_createStore('A');
    const other = React.unstable_createStore(0);
    function Reader() {
      const count = use(other);
      const text = use(id);
      const promise = useMemo(() => getAsyncText(text), [text]);
      return <Text text={use(promise) + count} />;
    }
    const root = ReactNoop.createRoot();
    await act(() => root.render(boundary(<Reader />)));
    assertLog(['Async text requested [A]', 'Loading...']);

    await act(() => other.set(1));
    assertLog([]);

    await act(() => resolveTextRequests('A'));
    assertLog(['A1']);
    expect(root).toMatchRenderedOutput('A1');
  });

  // @gate enableSuspendedMemoReuse && enableStore
  it('keeps the memo of a suspended store update when an unrelated store changes', async () => {
    const id = React.unstable_createStore('A');
    const theme = React.unstable_createStore(0);
    function Reader() {
      const t = use(theme);
      const text = use(id);
      const promise = useMemo(() => getAsyncText(text), [text]);
      return <Text text={use(promise) + t} />;
    }
    const root = ReactNoop.createRoot();
    await act(() => root.render(boundary(<Reader />)));
    assertLog(['Async text requested [A]', 'Loading...']);
    await act(() => resolveTextRequests('A'));
    assertLog(['A0']);

    await act(() => id.set('B'));
    assertLog(['Async text requested [B]', 'Loading...']);
    expect(root).toMatchRenderedOutput('A0');

    await act(() => theme.set(1));
    assertLog(['Loading...', 'A1', 'Loading...']);
    expect(root).toMatchRenderedOutput('A1');

    await act(() => resolveTextRequests('B'));
    assertLog(['B1']);
    expect(root).toMatchRenderedOutput('B1');
  });

  // @gate enableSuspendedMemoReuse && enableStore
  it('keeps a child memo when a skipped store write moves to another lane', async () => {
    const id = React.unstable_createStore('A');
    const theme = React.unstable_createStore(0);
    function Reader() {
      const t = use(theme);
      const text = use(id);
      return <Child text={text} t={t} />;
    }
    function Child({text, t}) {
      const promise = useMemo(() => getAsyncText(text), [text]);
      return <Text text={use(promise) + t} />;
    }
    const root = ReactNoop.createRoot();
    await act(() => root.render(boundary(<Reader />)));
    assertLog(['Async text requested [A]', 'Loading...']);
    await act(() => resolveTextRequests('A'));
    assertLog(['A0']);

    await act(() => id.set('B'));
    assertLog(['Async text requested [B]', 'Loading...']);
    expect(root).toMatchRenderedOutput('A0');

    await act(() => theme.set(1));
    assertLog(['Loading...', 'A1', 'Loading...']);
    expect(root).toMatchRenderedOutput('A1');

    await act(() => resolveTextRequests('B'));
    assertLog(['B1']);
    expect(root).toMatchRenderedOutput('B1');
  });

  // @gate enableSuspendedMemoReuse && enableStore
  it('compiled: keeps the cache of a suspended store update when an unrelated store changes', async () => {
    const id = React.unstable_createStore('A');
    const theme = React.unstable_createStore(0);
    // React Compiler output for:
    //   const t = use(theme);
    //   const text = use(id);
    //   const promise = useMemo(() => getAsyncText(text), [text]);
    //   return <Text text={use(promise) + t} />;
    function Reader() {
      const $ = c(2);
      const t = use(theme);
      const text = use(id);
      let t1;
      if ($[0] !== text) {
        t1 = getAsyncText(text);
        $[0] = text;
        $[1] = t1;
      } else {
        t1 = $[1];
      }
      return <Text text={use(t1) + t} />;
    }
    const root = ReactNoop.createRoot();
    await act(() => root.render(boundary(<Reader />)));
    assertLog(['Async text requested [A]', 'Loading...']);
    await act(() => resolveTextRequests('A'));
    assertLog(['A0']);

    await act(() => id.set('B'));
    assertLog(['Async text requested [B]', 'Loading...']);
    expect(root).toMatchRenderedOutput('A0');

    await act(() => theme.set(1));
    assertLog(['Loading...', 'A1', 'Loading...']);
    expect(root).toMatchRenderedOutput('A1');

    await act(() => resolveTextRequests('B'));
    assertLog(['B1']);
    expect(root).toMatchRenderedOutput('B1');
  });

  // @gate enableSuspendedMemoReuse && enableStore
  it('ends with the latest store value when a Transition retries after the store changed', async () => {
    const id = React.unstable_createStore('A');
    function Reader() {
      return <AsyncText text={use(id)} />;
    }
    const root = ReactNoop.createRoot();
    await act(() => root.render(<Text text="Shell" />));
    assertLog(['Shell']);

    await act(() => startTransition(() => root.render(<Reader />)));
    assertLog(['Async text requested [A]']);
    expect(root).toMatchRenderedOutput('Shell');

    await act(() => id.set('B'));
    assertLog([]);
    await act(() => resolveTextRequests('A'));
    assertLog(['A', 'Async text requested [B]']);
    expect(root).toMatchRenderedOutput('A');
    await act(() => resolveTextRequests('B'));
    assertLog(['B']);
    expect(root).toMatchRenderedOutput('B');
  });

  // @gate enableSuspendedMemoReuse
  it('saves a parent shared by siblings that suspend in different boundaries', async () => {
    function Reader({promise}) {
      return <Text text={use(promise)} />;
    }
    function Parent({step}) {
      const promise = useMemo(() => getAsyncText('P'), []);
      return (
        <>
          {boundary(<AsyncText text={'A' + step} />)}
          <Reader promise={promise} />
        </>
      );
    }
    const root = ReactNoop.createRoot();
    await act(() => root.render(boundary(<Parent step={1} />)));
    assertLog([
      'Async text requested [P]',
      'Async text requested [A1]',
      'Loading...',
      'Loading...',
      'Loading...',
    ]);

    await act(() => resolveTextRequests('A1'));
    assertLog([]);
    await act(() => resolveTextRequests('P'));
    assertLog(['A1', 'P']);
    expect(root).toMatchRenderedOutput('A1P');
  });

  // @gate enableSuspendedMemoReuse
  it('releases the suspended hooks after each of many transitions', async () => {
    let setId;
    function App() {
      const [id, _setId] = useState(0);
      setId = _setId;
      const promise = useMemo(() => getAsyncText(String(id)), [id]);
      return <Text text={use(promise)} />;
    }
    const root = ReactNoop.createRoot();
    await act(() => root.render(boundary(<App />)));
    assertLog(['Async text requested [0]', 'Loading...']);
    await act(() => resolveTextRequests('0'));
    assertLog(['0']);
    const {
      peekLaneStorage,
      pickArbitraryLaneIndex,
    } = require('../ReactFiberLane');
    const {getPermanentFiber} = require('../ReactFiberPermanentFiber');
    const fiberRoot = root._fiberRoot;
    let app = fiberRoot.current;
    while (app.type !== App) app = app.child;
    for (let i = 1; i <= 20; i++) {
      await act(() => startTransition(() => setId(i)));
      assertLog([`Async text requested [${i}]`, 'Loading...']);
      const index = pickArbitraryLaneIndex(fiberRoot.pendingLanes);
      const position = peekLaneStorage(index).get(getPermanentFiber(app));
      expect(position.attempts.length).toBe(1);
      await act(() => resolveTextRequests(String(i)));
      assertLog([String(i)]);
      expect(peekLaneStorage(index)).toBeNull();
      expect(fiberRoot.pausedRenders).toBeNull();
    }
  });

  describe('a mount that suspended', () => {
    function deferred() {
      let resolve;
      const p = new Promise(r => (resolve = r));
      p.go = resolve;
      return p;
    }
    // Each hook is used before the component suspends, and its setter was
    // captured in the first attempt.
    const cases = {
      useState: () => {
        const [s, set] = useState('init');
        return [s, useMemo(() => () => set('done'), [])];
      },
      useReducer: () => {
        const [s, d] = React.useReducer((a, b) => b, 'init');
        return [s, useMemo(() => () => d('done'), [])];
      },
      useTransition: () => {
        const [s, set] = useState('init');
        const [p, start] = React.useTransition();
        return [
          s + (p ? ' pending' : ''),
          useMemo(() => () => start(() => set('done')), []),
        ];
      },
      useTransitionAsync: () => {
        const [p, start] = React.useTransition();
        return [
          'x' + (p ? ' pending' : ''),
          useMemo(() => () => start(() => new Promise(() => {})), []),
        ];
      },
      useActionState: () => {
        const [s, run, p] = React.useActionState(async () => 'done', 'init');
        return [
          s + (p ? ' pending' : ''),
          useMemo(() => () => startTransition(() => run()), []),
        ];
      },
      useOptimistic: () => {
        const [s, set] = React.useOptimistic('init');
        return [
          s,
          useMemo(
            () => () =>
              startTransition(async () => {
                set('done');
                await new Promise(() => {});
              }),
            [],
          ),
        ];
      },
    };
    const expected = {
      useTransitionAsync: 'x pending',
    };
    Object.keys(cases).forEach(name => {
      // @gate enableSuspendedMemoReuse
      it('continues from ' + name, async () => {
        const hook = cases[name];
        const requests = [];
        const effects = [];
        let first = null;
        const setters = new Set();
        function App() {
          const [state, run] = hook();
          setters.add(run);
          if (first === null) first = run;
          React.useEffect(() => {
            effects.push('mount');
            return () => effects.push('unmount');
          }, []);
          const promise = useMemo(() => {
            const p = deferred();
            requests.push(p);
            return p;
          }, []);
          use(promise);
          const [after] = useState('after');
          React.useLayoutEffect(() => {
            effects.push('layout');
          }, []);
          return state + ' ' + after;
        }
        const root = ReactNoop.createRoot();
        await act(() =>
          root.render(
            <Suspense fallback="loading">
              <App />
            </Suspense>,
          ),
        );
        expect(root).toMatchRenderedOutput('loading');
        expect(requests.length).toBe(1);
        await act(() => requests[0].go());
        expect(requests.length).toBe(1);
        expect(root).toMatchRenderedOutput(
          (name === 'useTransitionAsync' ? 'x' : 'init') + ' after',
        );
        expect(effects).toEqual(['layout', 'mount']);
        await act(() => first());
        expect(root).toMatchRenderedOutput(
          (expected[name] || 'done') + ' after',
        );
        expect(setters.size).toBe(1);
        expect(effects).toEqual(['layout', 'mount']);
      });
    });
    // @gate enableSuspendedMemoReuse
    it('continues from useSyncExternalStore, useDeferredValue and useId', async () => {
      let value = 'init';
      const subs = new Set();
      const requests = [];
      function App() {
        const v = React.useSyncExternalStore(
          cb => {
            subs.add(cb);
            return () => subs.delete(cb);
          },
          () => value,
        );
        const dv = React.useDeferredValue(v);
        const id = React.useId();
        const promise = useMemo(() => {
          const p = deferred();
          requests.push(p);
          return p;
        }, []);
        use(promise);
        return v + dv + (id === React.useMemo(() => id, []));
      }
      const root = ReactNoop.createRoot();
      await act(() =>
        root.render(
          <Suspense fallback="loading">
            <App />
          </Suspense>,
        ),
      );
      value = 'late';
      await act(() => requests[0].go());
      expect(root).toMatchRenderedOutput('latelatetrue');
      expect(requests.length).toBe(1);
      expect(subs.size).toBe(1);
      value = 'x';
      await act(() => subs.forEach(cb => cb()));
      expect(root).toMatchRenderedOutput('xxtrue');
    });
  });
});
