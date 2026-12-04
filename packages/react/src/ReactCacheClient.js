/**
 * Copyright (c) Meta Platforms, Inc. and its affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import type {
  ClientCache,
  ClientCacheScope,
} from 'react-reconciler/src/ReactInternalTypes';

import {disableClientCache} from 'shared/ReactFeatureFlags';
import ReactSharedInternals from 'shared/ReactSharedInternals';

function noopCache<A: Iterable<mixed>, T>(fn: (...A) => T): (...A) => T {
  // On the client (i.e. not a Server Components environment) `cache` has
  // no caching behavior. We just return the function as-is.
  //
  // We intend to implement client caching in a future major release. In the
  // meantime, it's only exposed as an API so that Shared Components can use
  // per-request caching on the server without breaking on the client. But it
  // does mean they need to be aware of the behavioral difference.
  //
  // The rest of the behavior is the same as the server implementation — it
  // returns a new reference, extra properties like `displayName` are not
  // preserved, the length of the new function is 0, etc. That way apps can't
  // accidentally depend on those details.
  return function () {
    // $FlowFixMe[incompatible-type]: We don't want to use rest arguments since we transpile the code.
    return fn.apply(null, arguments);
  };
}

// On the client, a cache lives as long as a transition: every caller in one
// transition gets the same answer for the same arguments. The renderer decides
// which caches a call uses (see ReactFiberClientCache). This file only keys
// the answers, the same way the server does: each argument by identity,
// objects held weakly, and a thrown error cached and thrown again.
//
// It's best effort. A function that uses a hook, `use` included, can't be
// skipped on a hit without breaking the hooks of the component that calls it.
// So once a call of it uses one, the cached function only calls it.

const UNTERMINATED = 0;
const TERMINATED = 1;
const ERRORED = 2;

type CacheNode = {
  s: 0 | 1 | 2, // status: no answer yet, returned a value, or threw
  v: mixed, // the value or the error
  o: null | WeakMap<Function | Object, CacheNode>, // object arguments
  p: null | Map<mixed, CacheNode>, // primitive arguments
};

function createCacheNode(): CacheNode {
  return {s: UNTERMINATED, v: undefined, o: null, p: null};
}

type Args = $ReadOnlyArray<mixed>;

function isObjectKey(arg: mixed): boolean {
  return typeof arg === 'function' || (typeof arg === 'object' && arg !== null);
}

function isThenable(value: mixed): boolean {
  return (
    value !== null &&
    typeof value === 'object' &&
    // $FlowFixMe[prop-missing]
    typeof value.then === 'function'
  );
}

function findAnswer(
  cache: ClientCache,
  fn: Function,
  args: Args,
): CacheNode | void {
  let node: CacheNode | void = cache.get(fn);
  for (let i = 0; node !== undefined && i < args.length; i++) {
    const arg = args[i];
    if (isObjectKey(arg)) {
      const objectCache = node.o;
      node = objectCache === null ? undefined : objectCache.get(arg as any);
    } else {
      const primitiveCache = node.p;
      node = primitiveCache === null ? undefined : primitiveCache.get(arg);
    }
  }
  return node !== undefined && node.s !== UNTERMINATED ? node : undefined;
}

function writeAnswer(
  cache: ClientCache,
  fn: Function,
  args: Args,
  status: 1 | 2,
  value: mixed,
): void {
  let node: CacheNode;
  const fnNode: CacheNode | void = cache.get(fn);
  if (fnNode === undefined) {
    node = createCacheNode();
    cache.set(fn, node);
  } else {
    node = fnNode;
  }
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (isObjectKey(arg)) {
      let objectCache = node.o;
      if (objectCache === null) {
        objectCache = node.o = new WeakMap();
      }
      const next = objectCache.get(arg as any);
      if (next === undefined) {
        const created = createCacheNode();
        objectCache.set(arg as any, created);
        node = created;
      } else {
        node = next;
      }
    } else {
      let primitiveCache = node.p;
      if (primitiveCache === null) {
        primitiveCache = node.p = new Map();
      }
      const next = primitiveCache.get(arg);
      if (next === undefined) {
        const created = createCacheNode();
        primitiveCache.set(arg, created);
        node = created;
      } else {
        node = next;
      }
    }
  }
  node.s = status;
  node.v = value;
}

function findAnswerIn(
  caches: $ReadOnlyArray<ClientCache>,
  fn: Function,
  args: Args,
): CacheNode | void {
  for (let i = 0; i < caches.length; i++) {
    const answer = findAnswer(caches[i], fn, args);
    if (answer !== undefined) {
      return answer;
    }
  }
  return undefined;
}

function findSeed(
  scope: ClientCacheScope,
  fn: Function,
  args: Args,
): CacheNode | void {
  const seeds = scope.seeds;
  for (let i = 0; i < seeds.length; i++) {
    const caches = seeds[i];
    for (let j = 0; j < caches.length; j++) {
      const cache = caches[j];
      if (
        cache !== null &&
        scope.own.indexOf(cache) === -1 &&
        scope.held.indexOf(cache) === -1
      ) {
        const answer = findAnswer(cache, fn, args);
        if (answer !== undefined) {
          return answer;
        }
      }
    }
  }
  return undefined;
}

function clientCache<A: Iterable<mixed>, T>(fn: (...A) => T): (...A) => T {
  // Set once a call of `fn` uses a hook. From then on, `fn` is only called.
  let usesHooks = false;
  return function () {
    if (usesHooks) {
      // $FlowFixMe[incompatible-type]: We don't want to use rest arguments since we transpile the code.
      return fn.apply(null, arguments);
    }
    const dispatcher = ReactSharedInternals.A;
    let scope: null | ClientCacheScope = null;
    if (dispatcher !== null) {
      // Inside a render. Only a client renderer provides a scope, so on the
      // server (e.g. Fizz) the call isn't cached.
      const getScope = dispatcher.getClientCacheScope;
      if (getScope !== undefined) {
        scope = getScope();
      }
    } else {
      const getScope = ReactSharedInternals.C;
      if (getScope !== null) {
        scope = getScope();
      }
    }
    if (scope === null) {
      // $FlowFixMe[incompatible-type]: We don't want to use rest arguments since we transpile the code.
      return fn.apply(null, arguments);
    }
    // $FlowFixMe[incompatible-type]
    const args: Args = arguments;
    const own = scope.own;
    const held = scope.held;

    let answer = findAnswerIn(own, fn, args);
    if (answer !== undefined && own.length === 1 && held.length === 0) {
      // The common case: this transition already has the answer.
      if (answer.s === ERRORED) {
        throw answer.v;
      }
      return answer.v as any;
    }
    let heldHasAnswer;
    if (answer === undefined) {
      answer = findAnswerIn(held, fn, args);
      heldHasAnswer = answer !== undefined;
      if (answer === undefined) {
        // Another pending transition may already have the answer.
        answer = findSeed(scope, fn, args);
      }
    } else {
      heldHasAnswer = findAnswerIn(held, fn, args) !== undefined;
    }

    let status: 1 | 2;
    let value: mixed;
    if (answer !== undefined) {
      status = answer.s === ERRORED ? ERRORED : TERMINATED;
      value = answer.v;
    } else {
      const startCall =
        dispatcher !== null ? dispatcher.startClientCacheCall : undefined;
      const finishCall =
        dispatcher !== null ? dispatcher.finishClientCacheCall : undefined;
      if (startCall !== undefined) {
        startCall();
      }
      try {
        // $FlowFixMe[incompatible-type]: We don't want to use rest arguments since we transpile the code.
        value = fn.apply(null, arguments);
        status = TERMINATED;
      } catch (error) {
        value = error;
        status = ERRORED;
      }
      if (finishCall !== undefined && finishCall()) {
        // It used a hook. Nothing is cached, now or later. That includes a
        // call that suspended in `use`.
        usesHooks = true;
        if (status === ERRORED) {
          throw value;
        }
        return value as any;
      }
      if (status === ERRORED && isThenable(value)) {
        // A thrown promise suspends the caller. It isn't an answer.
        throw value;
      }
    }

    // Every cache this call is for keeps the answer, so a transition that has
    // one keeps it everywhere. What's held gets it only when none of it has
    // the answer.
    for (let i = 0; i < own.length; i++) {
      if (findAnswer(own[i], fn, args) === undefined) {
        writeAnswer(own[i], fn, args, status, value);
      }
    }
    if (!heldHasAnswer) {
      for (let i = 0; i < held.length; i++) {
        writeAnswer(held[i], fn, args, status, value);
      }
    }

    if (status === ERRORED) {
      throw value;
    }
    return value as any;
  };
}

export const cache: typeof noopCache = disableClientCache
  ? noopCache
  : clientCache;

// There's no AbortSignal on the client: a client cache isn't aborted, it's
// dropped once its transition is done.
export function cacheSignal(): null | AbortSignal {
  return null;
}
