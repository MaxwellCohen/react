import {
  Suspense,
  use,
  useMemo,
  useState,
  useSyncExternalStore,
} from 'react';

/**
 * Demo for enableSuspendedMountHookReuse (on in experimental preview builds).
 *
 * React Compiler (babel-plugin-react-compiler in vite.config.js) turns the
 * fetch in CompiledGreeting into a memo-cache slot. Without the flag, Suspense
 * fallback remounts the component, the cache is fresh, and a new promise is
 * created forever. With the flag, the suspended mount's compiler cache is
 * reused so the same promise resolves.
 */

let requestCount = 0;
const requestListeners = new Set();

function subscribeRequests(onStoreChange) {
  requestListeners.add(onStoreChange);
  return () => requestListeners.delete(onStoreChange);
}

function getRequestCount() {
  return requestCount;
}

function fetchMessage(label) {
  requestCount += 1;
  const n = requestCount;
  console.log(`request #${n}: ${label}`);
  for (const listener of requestListeners) {
    listener();
  }
  return new Promise(resolve => {
    setTimeout(() => resolve(`${label} (request #${n})`), 1200);
  });
}

function CompiledGreeting({label}) {
  // Intentionally no useMemo — the compiler should cache this promise.
  const message = fetchMessage(label);
  const text = use(message);
  return <p>{text}</p>;
}

function ManualMemoGreeting({label}) {
  const message = useMemo(() => fetchMessage(`${label} [manual]`), [label]);
  const text = use(message);
  return <p>{text}</p>;
}

export default function App() {
  const [key, setKey] = useState(0);
  const [mode, setMode] = useState('compiler');
  const requests = useSyncExternalStore(
    subscribeRequests,
    getRequestCount,
    getRequestCount,
  );

  return (
    <main>
      <h1>Suspended mount hook reuse</h1>
      <p className="meta">
        Preview of <code>enableSuspendedMountHookReuse</code> with React
        Compiler enabled. Suspending under Suspense should not issue a second
        request for the same cached promise.
      </p>

      <div className="panel">
        <p>
          Mode:{' '}
          <button
            type="button"
            onClick={() =>
              setMode(mode === 'compiler' ? 'manual' : 'compiler')
            }>
            {mode === 'compiler' ? 'Compiler cache' : 'Manual useMemo'}
          </button>
        </p>
        <p>
          Requests so far: <strong>{requests}</strong>
        </p>
        <button type="button" onClick={() => setKey(k => k + 1)}>
          Remount under Suspense
        </button>
      </div>

      <div className="panel" key={key}>
        <Suspense fallback={<p>Loading…</p>}>
          {mode === 'compiler' ? (
            <CompiledGreeting label="hello" />
          ) : (
            <ManualMemoGreeting label="hello" />
          )}
        </Suspense>
      </div>
    </main>
  );
}
