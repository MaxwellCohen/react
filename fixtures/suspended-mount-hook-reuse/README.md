# Suspended mount hook reuse (React Compiler demo)

StackBlitz / local demo for `enableSuspendedMountHookReuse` with **React Compiler** enabled via `babel-plugin-react-compiler`.

## Local

From a built experimental checkout:

```sh
yarn build react/index,react/jsx,react/compiler-runtime,react-dom/index,react-dom/client,scheduler --type=NODE -r=experimental
cd fixtures/suspended-mount-hook-reuse
npm install
cp -R ../../build/oss-experimental/react ../../build/oss-experimental/react-dom ../../build/oss-experimental/scheduler ./node_modules/
npm run dev
```

## What to look for

1. Open the page — one network-style request is logged, then the message resolves.
2. Click **Remount under Suspense** — with the flag on you should **not** see a second request for the same label.
3. Toggle to **Manual useMemo** for the same pattern without relying on the compiler cache.
