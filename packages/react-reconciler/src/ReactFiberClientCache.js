/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

// The caches behind `cache()` on the client.
//
// A cache belongs to a lane and lives as long as that lane has work pending on
// some root. The urgent lanes share one cache. It's for deduping, not storage:
// once the lane is done the cache is dropped whole, and a later update calls
// the function again.
//
// Inside a render, a call reads the caches of the lanes being rendered. Some
// content also holds caches, so that a later render can finish what an
// earlier one started without fetching again. They're kept on the content's
// Offscreen instance, or a dehydrated boundary's state, and the render finds
// them on the stack: every boundary and Offscreen fiber pushes the content
// its children are in along with its Suspense handler.
//
// - A Suspense boundary that a commit first leaves showing its fallback is
//   handed the caches of its own position in that commit's render. It holds
//   them until its content commits. A retry continues the transition that
//   left the boundary waiting, so it has no cache of its own in the content.
// - A dehydrated Suspense or Activity boundary waits from the commit that
//   mounts it, and hydrating it continues that render. Its state holds the
//   caches of its position, until content mounted in its place commits.
// - Hidden Activity content gets a cache at its first cached call while
//   hidden, and gets nothing from around it. It holds the cache until a
//   commit shows the content.
//
// On a miss, any call also reads the other lanes' caches before calling the
// function.

import type {Fiber, ClientCache, ClientCacheScope} from './ReactInternalTypes';
import type {Lane, Lanes, LaneMap} from './ReactFiberLane';
import type {StackCursor} from './ReactFiberStack';
import type {OffscreenInstance} from './ReactFiberOffscreenComponent';
import type {SuspenseState} from './ReactFiberSuspenseComponent';
import type {ActivityState} from './ReactFiberActivityComponent';

import {disableClientCache} from 'shared/ReactFeatureFlags';
import ReactSharedInternals from 'shared/ReactSharedInternals';
import {
  NoLanes,
  createLaneMap,
  getClientCacheLanes,
  getLanesPendingOnAnyRoot,
  pickArbitraryLaneIndex,
  removeLanesOfWaitingWork,
} from './ReactFiberLane';
import {peekEntangledActionLane} from './ReactFiberAsyncAction';
import {createCursor, push, pop} from './ReactFiberStack';
import {NoFlags, Visibility} from './ReactFiberFlags';
import {
  ActivityComponent,
  OffscreenComponent,
  SuspenseComponent,
} from './ReactWorkTags';
import {ensureScheduleIsScheduled} from './ReactFiberRootScheduler';
import {requestClientCacheLane} from './ReactFiberWorkLoop';

const laneCaches: LaneMap<ClientCache | null> = createLaneMap(null);
const seeds: $ReadOnlyArray<$ReadOnlyArray<ClientCache | null>> = [laneCaches];
const noCaches: $ReadOnlyArray<ClientCache> = [];
// The scope a call outside a render uses, by lane. Kept so a hit doesn't
// allocate.
const laneScopes: LaneMap<ClientCacheScope | null> = createLaneMap(null);
// The lanes that have a cache.
let lanesWithCaches: Lanes = NoLanes;
// The lanes of a commit that hasn't finished its layout phase. A view
// transition can run the mutation phase, where boundaries are handed caches,
// in a later task than the one that marked the lanes finished.
let committingLanes: Lanes = NoLanes;
// The lanes whose caches a call outside a render used in this event. An update
// may still follow in the same event.
let lanesCalledInEvent: Lanes = NoLanes;

// The lanes being rendered, and the scope of a call in the render outside any
// content that holds caches.
let renderLanes: Lanes = NoLanes;
let renderScope: ClientCacheScope | null = null;

// With more than one client renderer, the combined scope of the last call
// outside a render.
let lastScopeForEveryRenderer: ClientCacheScope | null = null;

function getLaneCache(index: number): ClientCache {
  let cache = laneCaches[index];
  if (cache === null) {
    cache = laneCaches[index] = new WeakMap();
    lanesWithCaches |= 1 << index;
  }
  return cache;
}

function getLaneCaches(lanes: Lanes): Array<ClientCache> {
  const caches = [];
  let remaining = getClientCacheLanes(lanes);
  while (remaining !== NoLanes) {
    const index = pickArbitraryLaneIndex(remaining);
    remaining &= ~(1 << index);
    caches.push(getLaneCache(index));
  }
  return caches;
}

function addCaches(
  list: $ReadOnlyArray<ClientCache>,
  caches: $ReadOnlyArray<ClientCache>,
): $ReadOnlyArray<ClientCache> {
  let result = list;
  for (let i = 0; i < caches.length; i++) {
    const cache = caches[i];
    if (result.indexOf(cache) === -1) {
      result = result.concat([cache]);
    }
  }
  return result;
}

// Drops the cache of every lane that no root has pending.
function dropFinishedClientCaches(): void {
  const keep = getClientCacheLanes(
    getLanesPendingOnAnyRoot() |
      // An async action's lane counts as pending until the action finishes.
      peekEntangledActionLane() |
      committingLanes |
      lanesCalledInEvent,
  );
  let drop = lanesWithCaches & ~keep;
  if (drop === NoLanes) {
    return;
  }
  lanesWithCaches &= ~drop;
  while (drop !== NoLanes) {
    const index = pickArbitraryLaneIndex(drop);
    drop &= ~(1 << index);
    laneCaches[index] = null;
    laneScopes[index] = null;
  }
  lastScopeForEveryRenderer = null;
}

// Called when the root schedule is processed, at the end of an event.
export function endClientCacheEvent(): void {
  lanesCalledInEvent = NoLanes;
  dropFinishedClientCaches();
}

// Called before a commit marks its lanes finished.
export function startClientCacheCommit(lanes: Lanes): void {
  committingLanes |= lanes;
}

// Called once a commit's layout effects have run. A lane the commit finished
// loses its cache now, not at the end of the event.
export function finishClientCacheCommit(): void {
  committingLanes = NoLanes;
  // Let go of the lane caches the last render looked up, so the ones dropped
  // here can be collected.
  renderScope = null;
  dropFinishedClientCaches();
}

// Outside a render, a call uses the cache of the lane an update scheduled
// right there would take.
function getClientCacheScopeOutsideRender(): ClientCacheScope {
  const lane: Lane = getClientCacheLanes(requestClientCacheLane());
  if (lanesCalledInEvent === NoLanes) {
    // Keep the cache for an update that may follow, until the event ends. The
    // end of the event also lets go of a transition lane the call claimed.
    ensureScheduleIsScheduled();
  }
  lanesCalledInEvent |= lane;
  const index = pickArbitraryLaneIndex(lane);
  let scope = laneScopes[index];
  if (scope === null) {
    scope = laneScopes[index] = {
      own: [getLaneCache(index)],
      held: noCaches,
      seeds,
    };
  }
  return scope;
}

if (!disableClientCache) {
  // Every client renderer adds its own caches. A call outside a render reads
  // and writes all of them.
  const prevGetScope = ReactSharedInternals.C;
  if (prevGetScope === null) {
    ReactSharedInternals.C = getClientCacheScopeOutsideRender;
  } else {
    let lastMine: ClientCacheScope | null = null;
    let lastTheirs: ClientCacheScope | null = null;
    ReactSharedInternals.C =
      function getClientCacheScopeForEveryRenderer(): ClientCacheScope {
        const mine = getClientCacheScopeOutsideRender();
        const theirs = prevGetScope();
        let scope = lastScopeForEveryRenderer;
        if (scope === null || mine !== lastMine || theirs !== lastTheirs) {
          lastMine = mine;
          lastTheirs = theirs;
          scope = lastScopeForEveryRenderer = {
            own: mine.own.concat(theirs.own),
            held: noCaches,
            seeds: mine.seeds.concat(theirs.seeds),
          };
        }
        return scope;
      };
  }
}

// Content that holds caches, as the cursor carries it through a render and the
// mutation phase tracks it through a commit. Each one is made where the
// content is entered and covers everything inside it.
type ClientCacheContent = {
  // Hidden content's or a waiting boundary's content's instance, whose caches
  // the content holds. Null for a dehydrated boundary.
  +instance: OffscreenInstance | null,
  // A dehydrated boundary's caches.
  +caches: $ReadOnlyArray<ClientCache> | null,
  // The content that holds caches around this one. Null inside hidden content,
  // which gets nothing from around it.
  +parent: ClientCacheContent | null,
  // Whether the position is in content that waits.
  +inWaitingContent: boolean,
  // Whether the position is in hidden content.
  +inHiddenContent: boolean,
  // What's held, nearest first, each cache once. Made at the first call.
  held: $ReadOnlyArray<ClientCache> | null,
  // The scope of a call in a render. Made at the first call.
  scope: ClientCacheScope | null,
};

function createContent(
  instance: OffscreenInstance | null,
  caches: $ReadOnlyArray<ClientCache> | null,
  parent: ClientCacheContent | null,
  isWaiting: boolean,
  isHidden: boolean,
): ClientCacheContent {
  return {
    instance,
    caches,
    parent,
    inWaitingContent: isWaiting || (parent !== null && parent.inWaitingContent),
    inHiddenContent: isHidden || (parent !== null && parent.inHiddenContent),
    held: null,
    scope: null,
  };
}

function getHeld(content: ClientCacheContent): $ReadOnlyArray<ClientCache> {
  let held = content.held;
  if (held === null) {
    let caches = content.caches;
    if (caches === null) {
      const instance: OffscreenInstance = content.instance as any;
      caches = instance._clientCaches;
      if (caches === null) {
        // Hidden content gets its cache at its first call.
        caches = instance._clientCaches = [new WeakMap()];
      }
    }
    held = addCaches(noCaches, caches);
    if (content.parent !== null) {
      held = addCaches(held, getHeld(content.parent));
    }
    content.held = held;
  }
  return held;
}

// The content a fiber's children are in, given the content around the fiber.
// The same in a render, where `fiber` is work in progress, and in a commit,
// where it's the finished tree.
function getContentOf(
  fiber: Fiber,
  isHidden: boolean,
  parent: ClientCacheContent | null,
): ClientCacheContent | null {
  switch (fiber.tag) {
    case SuspenseComponent:
    case ActivityComponent: {
      // A dehydrated boundary holds the caches of the render that mounted it.
      // Hydrating it continues that render. A commit of content in its place
      // replaces the state that holds them.
      const current = fiber.alternate;
      if (current !== null) {
        const state: SuspenseState | ActivityState | null =
          current.memoizedState;
        if (
          state !== null &&
          state.dehydrated !== null &&
          state.clientCaches !== null
        ) {
          return createContent(null, state.clientCaches, parent, true, false);
        }
      }
      return parent;
    }
    case OffscreenComponent: {
      const instance: OffscreenInstance = fiber.stateNode;
      const boundary = fiber.return;
      if (boundary !== null && boundary.tag === SuspenseComponent) {
        // A Suspense boundary's content, which waits while the boundary holds
        // caches, whether or not it's hidden.
        return instance._clientCaches !== null
          ? createContent(instance, null, parent, true, false)
          : parent;
      }
      if (isHidden) {
        return createContent(instance, null, null, false, true);
      }
      // Hidden content that's being revealed holds its cache until a commit
      // shows it.
      return instance._clientCaches !== null
        ? createContent(instance, null, parent, false, false)
        : parent;
    }
    default:
      // LegacyHidden content uses the lanes' caches like any other: it may not
      // hide anything, and nothing would let its cache go.
      return parent;
  }
}

// The lanes whose caches a position has as its own. Hidden content has none.
// In content that waits, only an update's lanes are its own.
function getOwnLanes(lanes: Lanes, content: ClientCacheContent): Lanes {
  if (content.inHiddenContent) {
    return NoLanes;
  }
  return content.inWaitingContent ? removeLanesOfWaitingWork(lanes) : lanes;
}

// The caches of a boundary's position, which it's handed when it starts to
// wait. The lanes' caches are made here if no call has made them, so every
// waiting boundary has one.
function getCachesOfPosition(
  content: ClientCacheContent | null,
  lanes: Lanes,
): $ReadOnlyArray<ClientCache> {
  if (content === null) {
    return getLaneCaches(lanes);
  }
  return addCaches(
    getLaneCaches(getOwnLanes(lanes, content)),
    getHeld(content),
  );
}

// In a render, the content the current position is in. Pushed along with the
// Suspense handler, by every boundary and Offscreen fiber.
const clientCacheContentCursor: StackCursor<ClientCacheContent | null> =
  createCursor(null);

export function pushClientCacheContent(fiber: Fiber, isHidden: boolean): void {
  push(
    clientCacheContentCursor,
    getContentOf(fiber, isHidden, clientCacheContentCursor.current),
    fiber,
  );
}

export function popClientCacheContent(fiber: Fiber): void {
  pop(clientCacheContentCursor, fiber);
}

export function resetClientCacheForRender(lanes: Lanes): void {
  renderLanes = lanes;
  renderScope = null;
}

export function getRenderScope(): ClientCacheScope {
  let scope = renderScope;
  if (scope === null) {
    scope = renderScope = {
      own: getLaneCaches(renderLanes),
      held: noCaches,
      seeds,
    };
  }
  return scope;
}

export function getClientCacheScopeInRender(): ClientCacheScope {
  const content = clientCacheContentCursor.current;
  if (content === null) {
    return getRenderScope();
  }
  let scope = content.scope;
  if (scope === null) {
    const ownLanes = getOwnLanes(renderLanes, content);
    const own =
      ownLanes === renderLanes ? getRenderScope().own : getLaneCaches(ownLanes);
    const held = [];
    const heldAround = getHeld(content);
    for (let i = 0; i < heldAround.length; i++) {
      const cache = heldAround[i];
      if (own.indexOf(cache) === -1) {
        held.push(cache);
      }
    }
    scope = content.scope = {own, held, seeds};
  }
  return scope;
}

// In the mutation phase, the content the commit is in. Set on entering a
// boundary or Offscreen fiber, and restored on leaving it.
let commitContent: ClientCacheContent | null = null;

export function enterClientCacheContentInCommit(
  fiber: Fiber,
  isHidden: boolean,
): ClientCacheContent | null {
  const prevContent = commitContent;
  commitContent = getContentOf(fiber, isHidden, prevContent);
  return prevContent;
}

export function leaveClientCacheContentInCommit(
  prevContent: ClientCacheContent | null,
): void {
  commitContent = prevContent;
}

// Called in the mutation phase before the commit enters a Suspense boundary's
// content. A boundary whose content the commit first hides behind its fallback
// is handed the caches of its own position in the render being committed. It
// holds them until a commit shows its content again.
export function commitClientCachesOfSuspenseBoundary(
  suspenseFiber: Fiber,
  committedLanes: Lanes,
): void {
  const offscreenFiber = suspenseFiber.child;
  if (
    offscreenFiber === null ||
    offscreenFiber.tag !== OffscreenComponent ||
    suspenseFiber.memoizedState === null
  ) {
    // Dehydrated, or showing its content. Shown content lets its caches go on
    // its own.
    return;
  }
  const current = suspenseFiber.alternate;
  const prevState: SuspenseState | null =
    current !== null ? current.memoizedState : null;
  if (prevState !== null && prevState.dehydrated !== null) {
    // It was dehydrated, and now shows its fallback on the client. It still
    // waits on what it held. Its state already counted as a fallback, so the
    // content isn't marked with a visibility change.
    const instance: OffscreenInstance = offscreenFiber.stateNode;
    instance._clientCaches = prevState.clientCaches;
  } else if ((offscreenFiber.flags & Visibility) !== NoFlags) {
    const instance: OffscreenInstance = offscreenFiber.stateNode;
    if (instance._clientCaches === null) {
      instance._clientCaches = getCachesOfPosition(
        commitContent,
        committedLanes,
      );
    }
  }
}

// Called in the mutation phase when a commit shows an Offscreen fiber's
// content: it lets go of what the content held.
export function commitClientCachesOfShownContent(offscreenFiber: Fiber): void {
  const instance: OffscreenInstance = offscreenFiber.stateNode;
  instance._clientCaches = null;
}

// Called when a render mounts a dehydrated Suspense or Activity boundary. It
// waits from the commit, and hydrating it continues this render. The state is
// new in this render, so a render that doesn't commit drops it, as if the
// commit had handed it.
export function handClientCachesToDehydratedBoundary(
  state: SuspenseState | ActivityState,
): void {
  state.clientCaches = getCachesOfPosition(
    clientCacheContentCursor.current,
    renderLanes,
  );
}
