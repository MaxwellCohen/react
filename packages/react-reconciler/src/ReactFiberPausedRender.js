/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import type {ReactContext, Thenable} from 'shared/ReactTypes';
import type {
  Fiber,
  FiberRoot,
  LaneStorage,
  MemoCache,
  HookType,
} from './ReactInternalTypes';
import type {FunctionComponentUpdateQueue, Hook} from './ReactFiberHooks';
import type {Flags} from './ReactFiberFlags';
import type {HeldLaneStorage} from './ReactFiberLaneStorage';
import type {Lane, Lanes} from './ReactFiberLane';

import {
  enablePermanentTree,
  enableSuspendedMemoReuse,
  enableStore,
  enableProfilerTimer,
  enableResumingInterruptedRenders,
} from 'shared/ReactFeatureFlags';

import is from 'shared/objectIs';
import shallowEqual from 'shared/shallowEqual';

import {
  isPrimaryRenderer,
  canMoveInitialChildren,
  HostTransitionContext,
} from './ReactFiberConfig';
import {isContextProvider as isLegacyContextProvider} from './ReactFiberLegacyContext';
import {canRenderPartialChildren} from './ReactFiberPermanentTree';
import {
  PermanentFiberId,
  getFirstChildInFinishedTree,
  getPermanentFiber,
  getSiblingInFinishedTree,
  hasPartialChildren,
} from './ReactFiberPermanentFiber';
import {forEachDirectUpdate, hasDirectUpdates} from './ReactFiberDirectUpdates';
import {
  ForceSuspenseFallback,
  hasSuspenseListContext,
  suspenseStackCursor,
} from './ReactFiberSuspenseContext';
import {findFirstSuspended} from './ReactFiberSuspenseComponent';
import {hasChangedProvider} from './ReactFiberNewContext';
import {readsChangedStore} from './ReactFiberStoreSnapshot';
import {
  DidCapture,
  DidPropagateContext,
  Forked,
  Incomplete,
  NoFlags,
  PerformedWork,
  Placement,
  PlacementDEV,
  ScheduleRetry,
  ShouldCapture,
  StaticMask,
  MountLayoutDev,
  MountPassiveDev,
} from './ReactFiberFlags';
import {
  DeferredLane,
  OffscreenLane,
  RetryLanes,
  includesOnlyTransitions,
  pickArbitraryLaneIndex,
  getLanesWithStorage,
  getLaneStorage,
  NoLane,
  NoLanes,
  includesDeferredWork,
  includesSomeLane,
  isDeferredRender,
  isSubsetOfLanes,
  removeLanes,
} from './ReactFiberLane';
import {HasViewTransitionMode} from './ReactTypeOfMode';
import {
  ActivityComponent,
  ClassComponent,
  ContextConsumer,
  ContextProvider,
  ForwardRef,
  Fragment,
  FunctionComponent,
  HostComponent,
  HostPortal,
  HostRoot,
  HostSingleton,
  MemoComponent,
  Mode,
  OffscreenComponent,
  Profiler,
  SimpleMemoComponent,
  SuspenseComponent,
  SuspenseListComponent,
} from './ReactWorkTags';
import {
  getHeldLaneStorageInRender,
  getLaneStorageOfPosition,
} from './ReactFiberLaneStorage';
import {getRetryWakeables} from './ReactFiberSuspenseComponent';

// When an update interrupts a render, the unfinished tree is kept, and the
// render continues from it later. There can be any number of paused trees.
//
// Two questions have to be answered for that:
//
// 1. Which fibers can a render write to? A paused tree owns the ones it's made
//    of. A render never uses those of another tree. What's committed is in the
//    permanent fibers, so nothing else points to the ones of a render.
//
// 2. What in a paused tree is still valid? Every change gets a number. The root
//    remembers the last change to each node, and to anything below it. What a
//    paused tree rendered before a change is outdated, and what's above it has
//    to be gone through to get there. Everything else is kept without looking
//    at it.
//
// Both are only tracked while something is paused.

// The numbers of the last change to a node, and to anything below it.
export type NodeChanges = {
  self: number,
  below: number,
};

export type PausedRender = {
  id: number,
  root: Fiber,
  // The lanes that were rendered, and those including entangled ones.
  lanes: Lanes,
  entangledLanes: Lanes,
  skippedLanes: Lanes,
  deferredLane: Lane,
  // The number of the last change when the tree was first paused.
  startedAt: number,
  // Nodes that rendered again after that, and the last change at that time.
  renderedAt: Map<Fiber, number>,
  // Nodes that began but didn't complete, and nodes that have to begin, either
  // because they didn't, or because they suspended.
  incomplete: Set<Fiber>,
  notStarted: Set<Fiber>,
  // What unwinding removed from nodes that didn't complete.
  deletions: Map<Fiber, Array<Fiber>>,
  // Suspense boundaries that switched to their fallback, as they were before.
  boundaries: Map<Fiber, SuspenseBoundaryCheckpoint>,
  // Boundaries that have to begin again. Those that weren't hydrated, because
  // what was decided about them, like whether to give up on hydrating, may be
  // different now. And those that suspended, but can't go back to a checkpoint.
  boundariesToRestart: Set<Fiber>,
  // Contexts that another tree changed since, and whether external stores were
  // read. Those can have changed without a change to the nodes that read them.
  changedContexts: Set<ReactContext<any>>,
  didReadStore: boolean,
  // What was mounting in boundaries that show their fallback instead, since the
  // last pause.
  behindFallback: Map<Fiber, Fiber>,
  // Hooks and compiler caches of components that have to begin again.
  hooks: HookSnapshots,
  // Whether something threw an error, or something changed that isn't tracked.
  mustStartOver: boolean,
};

type SuspenseBoundaryCheckpoint = {
  boundary: {[string]: any},
  primaryChild: Fiber,
  primaryChildFields: {[string]: any},
};

let lastChange: number = 0;
let lastRenderId: number = 0;

// The render in progress.
export let currentRenderId: number = 0;
let currentRoot: FiberRoot | null = null;
// useDeferredValue returns something else in a deferred render.
let isCurrentRenderDeferred: boolean = false;
export let resumedRender: PausedRender | null = null;
// What we know about the render in progress in case it doesn't commit. The same
// as resumedRender if there is one.
let attempt: PausedRender | null = null;
// The nodes of a resumed tree that are kept, but that we haven't come to yet.
const keptFibers: Set<Fiber> = new Set();
// What's below nodes that had to begin again, by the current fiber. If it's
// rendered with the same props, it can be kept.
const childrenToReuse: Map<Fiber, Fiber> = new Map();
// The same for those that were mounting. They have no current fiber, so they're
// found by their parent, and their key or index in it.
const mountsToReuse: Map<Fiber, Map<string | number, Fiber>> = new Map();

// Whether the children of a node can continue without the node beginning again.
// pushResumedWork has to push the same as beginWork did.
function canContinueInside(fiber: Fiber): boolean {
  switch (fiber.tag) {
    case HostRoot:
    case HostComponent:
    case HostSingleton:
    case HostPortal:
    case FunctionComponent:
    case ForwardRef:
    case SimpleMemoComponent:
    case MemoComponent:
    case ClassComponent:
    case ContextProvider:
    case ContextConsumer:
    case Fragment:
    case Mode:
    case Profiler:
      return true;
    case ActivityComponent:
      // Not dehydrated.
      return fiber.memoizedState === null;
    case SuspenseComponent:
    case OffscreenComponent: {
      // Showing its primary children, and did so before.
      const current = fiber.alternate;
      return (
        fiber.memoizedState === null &&
        (current === null || current.memoizedState === null)
      );
    }
    default:
      return false;
  }
}

export function getAttempt(): PausedRender {
  if (attempt === null) {
    attempt = {
      id: currentRenderId,
      root: null as any,
      lanes: NoLanes,
      entangledLanes: NoLanes,
      skippedLanes: NoLanes,
      deferredLane: NoLane,
      startedAt: lastChange,
      renderedAt: new Map(),
      incomplete: new Set(),
      notStarted: new Set(),
      deletions: new Map(),
      boundaries: new Map(),
      boundariesToRestart: new Set(),
      changedContexts: new Set(),
      didReadStore: false,
      behindFallback: new Map(),
      hooks: new WeakMap(),
      mustStartOver: false,
    };
  }
  return attempt;
}

function getNodeChanges(root: FiberRoot, permanent: Fiber): NodeChanges {
  let changedNodes = root.changedNodes;
  if (changedNodes === null) {
    // Deleted nodes don't have to stay until the paused render continues.
    changedNodes = root.changedNodes = new WeakMap();
  }
  let changes = changedNodes.get(permanent);
  if (changes === undefined) {
    changes = {self: 0, below: 0};
    changedNodes.set(permanent, changes);
  }
  return changes;
}

export function markFiberOwner(current: Fiber, workInProgress: Fiber): void {
  if (enablePermanentTree) {
    current.renderId = PermanentFiberId;
    workInProgress.renderId = currentRenderId;
  }
  if (enableResumingInterruptedRenders) {
    // It's about to be overwritten.
    if (childrenToReuse.size !== 0) {
      childrenToReuse.delete(current);
    }
    if (keptFibers.size !== 0) {
      keptFibers.delete(workInProgress);
    }
  }
}

function markChanged(root: FiberRoot, fiber: Fiber): void {
  const change = ++lastChange;
  const node = getPermanentFiber(fiber);
  getNodeChanges(root, node).self = change;
  let parent = node.return;
  while (parent !== null) {
    const permanentParent = getPermanentFiber(parent);
    getNodeChanges(root, permanentParent).below = change;
    parent = permanentParent.return;
  }
}

// Called when an update was added to the queue of a node.
export function markUpdatedWhilePaused(root: FiberRoot, fiber: Fiber): void {
  if (
    enableResumingInterruptedRenders &&
    (root.pausedRenders !== null ||
      // Not paused anymore, but we haven't looked at it yet.
      (resumedRender !== null && currentRoot === root))
  ) {
    markChanged(root, fiber);
  }
}

// Called when a render works on a class component, or a commit hides it. Both set
// the props and state of its instance, which is shared by all fibers of the node.
export function markClassInstanceUsed(
  fiber: Fiber,
  root: FiberRoot | null = currentRoot,
): void {
  if (
    enableResumingInterruptedRenders &&
    root !== null &&
    root.pausedRenders !== null
  ) {
    markChanged(root, fiber);
  }
}

function didChange(previous: Fiber, finished: Fiber): boolean {
  return (
    (finished.flags & PerformedWork) !== NoFlags ||
    // If a memo component accepts different props, only what's below it changes.
    (finished.memoizedProps !== previous.memoizedProps &&
      finished.tag !== MemoComponent) ||
    finished.memoizedState !== previous.memoizedState ||
    finished.updateQueue !== previous.updateQueue ||
    finished.ref !== previous.ref ||
    finished.type !== previous.type
  );
}

// Called when a tree is about to commit.
export function trackChangesOfCommit(
  root: FiberRoot,
  finishedWork: Fiber,
): void {
  const pausedRenders = root.pausedRenders;
  if (!enableResumingInterruptedRenders || pausedRenders === null) {
    return;
  }
  const change = ++lastChange;
  const nodes = [finishedWork];
  while (nodes.length > 0) {
    const finished: Fiber = nodes.pop() as any;
    const permanent = finished.alternate;
    if (permanent === null) {
      // It was mounted, and so was everything below it.
      continue;
    }
    if (didChange(permanent, finished)) {
      if (
        finished.tag === HostRoot ||
        (finished.tag === ClassComponent &&
          isLegacyContextProvider(finished.type))
      ) {
        // Everything in the paused trees may depend on this.
        discardPausedRenders(root);
        return;
      }
      getNodeChanges(root, permanent).self = change;
      if (
        finished.tag === ContextProvider &&
        !is(finished.memoizedProps.value, permanent.memoizedProps.value)
      ) {
        markContextChanged(pausedRenders, finished.type);
      } else if (isTransitionAwareForm(finished)) {
        markContextChanged(pausedRenders, HostTransitionContext);
      }
    }
    if (hasDirectUpdates(finished)) {
      getNodeChanges(root, permanent).below = change;
      forEachDirectUpdate(finished, leaf => {
        getNodeChanges(root, leaf).self = change;
      });
    }
    if (finished.child !== permanent.child) {
      getNodeChanges(root, permanent).below = change;
      let child = finished.child;
      while (child !== null) {
        nodes.push(child);
        child = child.sibling;
      }
    }
  }
}

function markContextChanged(
  pausedRenders: Array<PausedRender>,
  context: ReactContext<any>,
): void {
  for (let i = 0; i < pausedRenders.length; i++) {
    pausedRenders[i].changedContexts.add(context);
  }
}

// These provide what useFormStatus reads.
function isTransitionAwareForm(fiber: Fiber): boolean {
  return fiber.tag === HostComponent && fiber.memoizedState !== null;
}

// Called when a node throws. It has to begin again to find out whether it still
// does.
export function markThrew(
  workInProgress: Fiber,
  didSuspend: boolean,
  renderLanes: Lanes,
): void {
  if (enableResumingInterruptedRenders) {
    const currentAttempt = getAttempt();
    currentAttempt.notStarted.add(workInProgress);
    if (!didSuspend) {
      currentAttempt.mustStartOver = true;
    } else if (enableSuspendedMemoReuse) {
      saveSuspendedHooks(currentAttempt, workInProgress, renderLanes);
    }
  }
}

// Called when a render restarts while a unit of work waits on data in place.
export function saveSuspendedUnitOfWork(
  workInProgress: Fiber,
  renderLanes: Lanes,
): void {
  if (enableResumingInterruptedRenders && enableSuspendedMemoReuse) {
    saveSuspendedHooks(getAttempt(), workInProgress, renderLanes);
  }
}

// Called for each node that is unwound without having captured something.
export function markUnwound(
  workInProgress: Fiber,
  didSkipSiblings: boolean,
): void {
  if (!enableResumingInterruptedRenders) {
    return;
  }
  const {incomplete, notStarted, deletions} = getAttempt();
  if (didSkipSiblings) {
    markNotStarted(notStarted, workInProgress.sibling);
  }
  const parent = workInProgress.return;
  if (parent !== null) {
    incomplete.add(parent);
    const deletedChildren = parent.deletions;
    if (deletedChildren !== null && !deletions.has(parent)) {
      deletions.set(parent, deletedChildren);
    }
  }
}

// To get to a node that has to begin again, its parents are gone through.
function markParentsIncomplete(
  incomplete: Set<Fiber>,
  node: Fiber,
  end: Fiber | null = null,
): void {
  let parent = node.return;
  while (parent !== null && parent !== end) {
    incomplete.add(parent);
    parent = parent.return;
  }
}

function markNotStarted(
  notStarted: Set<Fiber>,
  firstSibling: Fiber | null,
): void {
  let sibling = firstSibling;
  while (sibling !== null) {
    // If it was kept from an earlier attempt, it's in the same state as then.
    if (!keptFibers.has(sibling)) {
      notStarted.add(sibling);
    }
    sibling = sibling.sibling;
  }
}

function copyFields(fiber: Fiber): {[string]: any} {
  const fields: {[string]: any} = {};
  for (const key in fiber) {
    if (key !== 'alternate') {
      fields[key] = (fiber as any)[key];
    }
  }
  return fields;
}

function restoreFields(fiber: Fiber, fields: {[string]: any}): void {
  for (const key in fields) {
    (fiber as any)[key] = fields[key];
  }
  // From the point where something inside of it had suspended.
  fiber.flags &= ~(DidCapture | ShouldCapture | ScheduleRetry | Incomplete);
}

// Called when a boundary has captured something, before it begins again.
export function markCaptured(boundary: Fiber): void {
  if (!enableResumingInterruptedRenders) {
    return;
  }
  const {boundaries, boundariesToRestart, behindFallback} = getAttempt();
  const primaryChild = boundary.child;
  if (
    boundary.tag === SuspenseComponent &&
    boundary.memoizedState === null &&
    primaryChild !== null &&
    primaryChild.tag === OffscreenComponent &&
    primaryChild.child !== null &&
    primaryChild.child.alternate === null &&
    (primaryChild.alternate === null || primaryChild.alternate.child === null)
  ) {
    behindFallback.set(boundary, primaryChild.child);
  }
  if (
    boundary.tag === SuspenseComponent &&
    primaryChild !== null &&
    canContinueInside(boundary)
  ) {
    boundaries.set(boundary, {
      boundary: copyFields(boundary),
      primaryChild,
      primaryChildFields: copyFields(primaryChild),
    });
  } else {
    boundariesToRestart.add(boundary);
  }
}

// Called before another render starts, if this one won't commit. `next` is the
// node that it would have worked on next, or null if it got to the end.
export function pauseRender(
  root: FiberRoot,
  paused: PausedRender,
  next: Fiber | null,
): void {
  if (!enableResumingInterruptedRenders || paused.mustStartOver) {
    return;
  }
  const {incomplete, notStarted, deletions, boundaries, boundariesToRestart} =
    paused;
  if (next !== null) {
    if (!keptFibers.has(next)) {
      notStarted.add(next);
    }
    markNotStarted(notStarted, next.sibling);
    let parent = next.return;
    while (parent !== null) {
      incomplete.add(parent);
      markNotStarted(notStarted, parent.sibling);
      parent = parent.return;
    }
  }
  // Go back to before the fallbacks were shown.
  boundaries.forEach(({boundary, primaryChild, primaryChildFields}, fiber) => {
    // A SuspenseList adds its rows to the others only after they rendered.
    const sibling = fiber.sibling;
    restoreFields(fiber, boundary);
    fiber.sibling = sibling;
    // These were set so that it would begin again and show the fallback.
    fiber.lanes = NoLanes;
    fiber.updateQueue = null;
    restoreFields(primaryChild, primaryChildFields);
    incomplete.add(fiber);
    markParentsIncomplete(incomplete, fiber);
  });
  boundaries.clear();
  // If the data arrives before this could commit its fallbacks.
  keepBehindFallbacks(
    paused,
    isDeferredRender(paused.lanes, paused.entangledLanes),
  );
  boundariesToRestart.forEach(boundary => {
    notStarted.add(boundary);
    markParentsIncomplete(incomplete, boundary);
  });
  boundariesToRestart.clear();
  deletions.forEach((deletionsOfFiber, fiber) => {
    fiber.deletions = deletionsOfFiber;
  });
  deletions.clear();
  incomplete.add(paused.root);

  const pausedRenders = root.pausedRenders;
  if (pausedRenders === null) {
    root.pausedRenders = [paused];
  } else if (!pausedRenders.includes(paused)) {
    pausedRenders.push(paused);
  }
}

export function discardPausedRenders(root: FiberRoot): void {
  if (enableResumingInterruptedRenders) {
    root.pausedRenders = null;
    root.changedNodes = null;
  }
}

// Called when a paused render continues with other lanes. What it finished is the
// same with those, unless a node has an update that's only in one of them.
function markDifferentUpdates(root: FiberRoot, lanes: Lanes): void {
  const nodes = [root.current];
  while (nodes.length > 0) {
    const node: Fiber = nodes.pop() as any;
    if (includesSomeLane(node.lanes, lanes)) {
      markChanged(root, node);
    }
    if (includesSomeLane(node.childLanes, lanes)) {
      let child = node.child;
      while (child !== null) {
        nodes.push(child);
        child = child.sibling;
      }
    }
  }
}

function forgetAttempt(): void {
  resumedRender = null;
  attempt = null;
  keptFibers.clear();
  childrenToReuse.clear();
  mountsToReuse.clear();
}

// Called when a render starts. If it continues a paused one, returns that.
export function startRender(
  root: FiberRoot,
  lanes: Lanes,
  entangledLanes: Lanes,
): PausedRender | null {
  if (enablePermanentTree) {
    currentRenderId = ++lastRenderId;
  }
  if (!enableResumingInterruptedRenders) {
    return null;
  }
  currentRoot = root;
  isCurrentRenderDeferred = isDeferredRender(lanes, entangledLanes);
  forgetAttempt();

  const pausedRenders = root.pausedRenders;
  if (pausedRenders === null) {
    return null;
  }
  const remaining = [];
  let resumed: PausedRender | null = null;
  for (let i = 0; i < pausedRenders.length; i++) {
    const paused = pausedRenders[i];
    if (!includesSomeLane(paused.entangledLanes, entangledLanes)) {
      remaining.push(paused);
    } else if (
      isDeferredRender(paused.lanes, paused.entangledLanes) ===
        isCurrentRenderDeferred &&
      (resumed === null || resumed.entangledLanes !== entangledLanes)
    ) {
      resumed = paused;
    }
  }
  root.pausedRenders = remaining.length > 0 ? remaining : null;
  if (resumed !== null) {
    resumedRender = attempt = resumed;
    currentRenderId = resumed.id;
    keptFibers.add(resumed.root);
    connectToPermanent(resumed.root);
    markOutdatedReads(root, resumed);
    if (resumed.entangledLanes !== entangledLanes) {
      markDifferentUpdates(root, resumed.entangledLanes ^ entangledLanes);
      resumed.skippedLanes = removeLanes(resumed.skippedLanes, entangledLanes);
    }
  } else if (root.pausedRenders === null) {
    root.changedNodes = null;
  }
  return resumed;
}

export function didResumePausedRender(root: FiberRoot): boolean {
  return (
    enableResumingInterruptedRenders &&
    resumedRender !== null &&
    currentRoot === root
  );
}

// Called when a render commits, after its lanes were marked as finished.
export function releasePausedRendersOnCommit(root: FiberRoot): void {
  if (!enableResumingInterruptedRenders) {
    return;
  }
  if (currentRoot === root) {
    if (attempt !== null && !attempt.mustStartOver) {
      keepBehindFallbacks(attempt, isCurrentRenderDeferred);
    }
    currentRoot = null;
    forgetAttempt();
  }
  const pausedRenders = root.pausedRenders;
  if (pausedRenders !== null) {
    const remaining = pausedRenders.filter(
      paused =>
        isSubsetOfLanes(root.pendingLanes, paused.lanes) ||
        // A newer value gets another lane. The render for that can continue it.
        (includesSomeLane(paused.entangledLanes, DeferredLane) &&
          includesDeferredWork(root.pendingLanes)),
    );
    root.pausedRenders = remaining.length > 0 ? remaining : null;
  }
  if (root.pausedRenders === null) {
    root.changedNodes = null;
  }
}

// Called when a boundary that isn't hydrated yet begins.
export function markDehydratedBoundary(workInProgress: Fiber): void {
  if (enableResumingInterruptedRenders) {
    getAttempt().boundariesToRestart.add(workInProgress);
  }
}

// The cache in a render lane may shadow a different entry held by the
// boundary. A retry after a fallback must consult the boundary's cache.
const laneStorageReaders: WeakSet<Fiber> = new WeakSet();
export function markReadFromLaneStorage(fiber: Fiber): void {
  laneStorageReaders.add(fiber);
}

// Called when a component reads from an external store.
export function markDidReadStore(): void {
  if (enableResumingInterruptedRenders) {
    getAttempt().didReadStore = true;
  }
}

// Marks the components that read something that has a different value now.
function markOutdatedReads(root: FiberRoot, paused: PausedRender): void {
  const {changedContexts, didReadStore} = paused;
  if (changedContexts.size > 0 || didReadStore) {
    markOutdatedReadsInTree(root, paused.root, changedContexts, false);
    changedContexts.clear();
  }
}

// If the contexts changed in the tree itself, what it shares with the current
// tree is outdated too.
function markOutdatedReadsInTree(
  root: FiberRoot,
  tree: Fiber,
  changedContexts: Set<ReactContext<any>>,
  includeShared: boolean,
): void {
  const nodes = [tree];
  while (nodes.length > 0) {
    const node: Fiber = nodes.pop() as any;
    if (readsChangedContext(node, changedContexts) || needsStoreRecheck(node)) {
      markChanged(root, node);
    }
    if (includeShared) {
      let child = getFirstChildInFinishedTree(node);
      while (child !== null) {
        nodes.push(child);
        child = getSiblingInFinishedTree(child, node);
      }
    } else if (node.child !== null && node.child.renderId === node.renderId) {
      let child: Fiber | null = node.child;
      while (child !== null) {
        nodes.push(child);
        child = child.sibling;
      }
    }
  }
}

function readsChangedContext(
  fiber: Fiber,
  changedContexts: Set<ReactContext<any>>,
): boolean {
  let dependency =
    fiber.dependencies !== null ? fiber.dependencies.firstContext : null;
  while (dependency !== null) {
    if (changedContexts.has(dependency.context as any)) {
      return true;
    }
    dependency = dependency.next;
  }
  return false;
}

function wasHiddenSince(root: FiberRoot, fiber: Fiber, since: number): boolean {
  const current = fiber.alternate;
  if (
    current === null ||
    current.memoizedState === null ||
    root.changedNodes === null
  ) {
    return false;
  }
  const changes = root.changedNodes.get(getPermanentFiber(fiber));
  return changes !== undefined && changes.self > since;
}

// A store read depends on the lanes and any overlapping writes, even if the
// latest value is unchanged, so a resumed render checks it again.
function needsStoreRecheck(fiber: Fiber): boolean {
  if (
    enableStore &&
    (fiber.tag === FunctionComponent ||
      fiber.tag === ForwardRef ||
      fiber.tag === SimpleMemoComponent)
  ) {
    const updateQueue: FunctionComponentUpdateQueue | null =
      fiber.updateQueue as any;
    if (updateQueue !== null && updateQueue.storeReads != null) {
      return true;
    }
  }
  return readsChangedStore(fiber);
}

// Paused subtrees and suspended hooks must agree on a mounting child's
// identity. Keep optimistic keys separate from unkeyed children, as in
// mapRemainingChildren.
function getKeyOrIndex(child: Fiber): string | number {
  const key = child.key;
  return key === null
    ? child.index
    : typeof key === 'string'
      ? key
      : -child.index - 1;
}

// Called before a kept node begins again. If it's going to be another fiber,
// that's the parent.
function collectChildrenToReuse(
  workInProgress: Fiber,
  parent: Fiber = workInProgress.alternate || workInProgress,
): void {
  const root = currentRoot;
  const resumed = resumedRender;
  if (resumed === null || root === null) {
    return;
  }
  let child = workInProgress.child;
  if (
    child === null ||
    child.renderId !== workInProgress.renderId ||
    // They're already in an instance that is going to be replaced.
    (hasUnmountedInstance(workInProgress) &&
      !canMoveInitialChildren(workInProgress.type))
  ) {
    return;
  }
  if (isTransitionAwareForm(workInProgress)) {
    // The transition may have a different state now.
    markOutdatedReadsInTree(
      root,
      workInProgress,
      new Set([HostTransitionContext]),
      true,
    );
  }
  const {notStarted, renderedAt, startedAt} = resumed;
  const lastRendered = renderedAt.get(workInProgress) || startedAt;
  const didForceFallbacks =
    workInProgress.tag === SuspenseListComponent &&
    (workInProgress.flags & DidCapture) !== NoFlags;
  while (child !== null) {
    if (
      !notStarted.has(child) &&
      // The list may have made this row show its fallback, and may not do that
      // now. Rows that show their content don't depend on what it decided.
      (!didForceFallbacks || findFirstSuspended(child) === null)
    ) {
      // The node is about to get a newer number, which isn't true for these.
      if (!renderedAt.has(child)) {
        renderedAt.set(child, lastRendered);
      }
      if (child.alternate !== null) {
        childrenToReuse.set(child.alternate as any, child);
      }
      if (child.tag === OffscreenComponent) {
        // It belongs to a boundary, which always creates it again. If that was
        // about to replace its fallback, what's in it is kept too. But if it was
        // hidden since, there's more to do to show it again.
        if (
          child.memoizedState === null &&
          !wasHiddenSince(root, child, lastRendered)
        ) {
          collectChildrenToReuse(child, child.alternate || parent);
        }
      } else if (child.alternate === null) {
        let mounts = mountsToReuse.get(parent);
        if (mounts === undefined) {
          mounts = new Map();
          mountsToReuse.set(parent, mounts);
        }
        mounts.set(getKeyOrIndex(child), child);
      }
    }
    child = child.sibling;
  }
}

function rendersTheSame(child: Fiber, nextProps: any, nextRef: any): boolean {
  if (child.ref !== nextRef) {
    return false;
  }
  const prevProps: any = child.memoizedProps;
  if (prevProps === nextProps) {
    return true;
  }
  if (child.tag === SimpleMemoComponent) {
    return shallowEqual(prevProps, nextProps);
  }
  if (child.tag === MemoComponent) {
    const compare = child.type.compare;
    return (compare !== null ? compare : shallowEqual)(prevProps, nextProps);
  }
  return false;
}

// Returns the fiber of a child that was kept, if it would render the same with
// these props.
export function reuseChild(current: Fiber, nextProps: any): Fiber | null {
  const root = currentRoot;
  if (
    !enableResumingInterruptedRenders ||
    root === null ||
    childrenToReuse.size === 0
  ) {
    return null;
  }
  const child = childrenToReuse.get(current);
  if (child === undefined) {
    return null;
  }
  // The ref of an element is one of its props. Only fragments get their children
  // instead.
  const nextRef =
    child.tag === Fragment ? current.ref : (nextProps && nextProps.ref) || null;
  if (!rendersTheSame(child, nextProps, nextRef)) {
    childrenToReuse.delete(current);
    reuseOnlyChildren(root, child, nextProps, current);
    return null;
  }
  child.pendingProps = child.memoizedProps;
  // It may have moved since.
  child.index = current.index;
  child.flags &= ~(Placement | PlacementDEV);
  keptFibers.add(child);
  return child;
}

// It doesn't render the same, but what's below it still may.
function reuseOnlyChildren(
  root: FiberRoot,
  child: Fiber,
  nextProps: any,
  parent: Fiber,
): void {
  if (
    child.tag === ContextProvider &&
    !is(child.memoizedProps.value, nextProps.value)
  ) {
    // What's below it read the value from before.
    markOutdatedReadsInTree(root, child, new Set([child.type]), true);
  }
  collectChildrenToReuse(child, parent);
}

// If something suspends while it mounts, a boundary shows its fallback. When the
// data is there, what's next to it doesn't have to mount again.
type KeptBehindFallback = {
  isDeferred: boolean,
  firstChild: Fiber,
  incomplete: Set<Fiber>,
  notStarted: Set<Fiber>,
};

// By the permanent fiber of the boundary.
const keptBehindFallback: WeakMap<Fiber, KeptBehindFallback> = new WeakMap();

function keepBehindFallbacks(render: PausedRender, isDeferred: boolean): void {
  const {behindFallback, incomplete, notStarted} = render;
  behindFallback.forEach((firstChild, boundary) => {
    if (boundary.memoizedState !== null) {
      keptBehindFallback.set(getPermanentFiber(boundary), {
        isDeferred,
        firstChild,
        incomplete,
        notStarted,
      });
    }
  });
  behindFallback.clear();
}

function hasDifferentContext(fiber: Fiber): boolean {
  let dependency =
    fiber.dependencies !== null ? fiber.dependencies.firstContext : null;
  while (dependency !== null) {
    const context: ReactContext<any> = dependency.context as any;
    if (
      !is(
        dependency.memoizedValue,
        // $FlowFixMe[constant-condition]
        isPrimaryRenderer ? context._currentValue : context._currentValue2,
      )
    ) {
      return true;
    }
    dependency = dependency.next;
  }
  return false;
}

function isShowingFallback(fiber: Fiber): boolean {
  return fiber.tag === SuspenseComponent && fiber.memoizedState !== null;
}

// Whether nothing that a boundary waits for has arrived since it suspended.
function isWaiting(boundary: Fiber): boolean {
  const wakeables = getRetryWakeables(boundary.updateQueue as any);
  if (wakeables === null) {
    return false;
  }
  let result = true;
  wakeables.forEach(wakeable => {
    if ((wakeable as any as Thenable<mixed>).status !== 'pending') {
      result = false;
    }
  });
  return result;
}

// Called when a boundary renders its children again after it showed its fallback.
// From here on, this render continues with what was kept.
function continueBehindFallback(boundary: Fiber, parent: Fiber): void {
  const kept = keptBehindFallback.get(boundary);
  if (kept === undefined) {
    return;
  }
  keptBehindFallback.delete(boundary);
  if (kept.isDeferred !== isCurrentRenderDeferred) {
    return;
  }
  const current = getAttempt();
  const {incomplete, notStarted} = current;
  const mounts: Map<string | number, Fiber> = new Map();
  const nodes: Array<Fiber> = [];
  let child: Fiber | null = kept.firstChild;
  while (child !== null) {
    if (!kept.notStarted.has(child)) {
      mounts.set(getKeyOrIndex(child), child);
      nodes.push(child);
    }
    child = child.sibling;
  }
  if (mounts.size === 0) {
    return;
  }
  while (nodes.length > 0) {
    const node: Fiber = nodes.pop() as any;
    node.renderId = currentRenderId;
    if (enableProfilerTimer) {
      // This was reported when the fallback committed.
      node.actualDuration = -0;
      node.actualStartTime = -1.1;
    }
    if (kept.incomplete.has(node)) {
      incomplete.add(node);
    }
    const hasNewData = isShowingFallback(node) && !isWaiting(node);
    if (hasNewData) {
      node.updateQueue = null;
    }
    if (
      hasNewData ||
      kept.notStarted.has(node) ||
      laneStorageReaders.has(node) ||
      hasDifferentContext(node) ||
      needsStoreRecheck(node)
    ) {
      notStarted.add(node);
      markParentsIncomplete(incomplete, node, kept.firstChild.return);
    }
    let next = node.child;
    while (next !== null) {
      nodes.push(next);
      next = next.sibling;
    }
  }
  mountsToReuse.set(parent, mounts);
  resumedRender = current;
}

// Called when a node has new children. Replaces the ones that were just created
// with those that had already been mounting. Returns the first one.
export function reuseMountedChildren(
  returnFiber: Fiber,
  firstChild: Fiber | null,
): Fiber | null {
  const root = currentRoot;
  if (!enableResumingInterruptedRenders || root === null) {
    return firstChild;
  }
  const isOffscreen = returnFiber.tag === OffscreenComponent;
  const boundary = isOffscreen ? returnFiber.return : null;
  // An Offscreen that's new is recreated each time, so it goes by its parent.
  const workParent =
    boundary !== null && returnFiber.alternate === null
      ? boundary
      : returnFiber;
  const parent = workParent.alternate || workParent;
  if (boundary !== null && boundary.tag === SuspenseComponent) {
    continueBehindFallback(getPermanentFiber(boundary), parent);
  }
  if (mountsToReuse.size === 0) {
    return firstChild;
  }
  const mounts = mountsToReuse.get(parent);
  if (mounts === undefined) {
    return firstChild;
  }
  let first = firstChild;
  let previous: Fiber | null = null;
  let created = firstChild;
  while (created !== null) {
    let child: Fiber = created;
    const keyOrIndex = getKeyOrIndex(created);
    const mounted = mounts.get(keyOrIndex);
    if (
      created.alternate === null &&
      mounted !== undefined &&
      isSameKindOfMount(created, mounted)
    ) {
      mounts.delete(keyOrIndex);
      if (rendersTheSame(mounted, created.pendingProps, created.ref)) {
        child = mounted;
        replaceCreatedChild(created, child);
        if (previous === null) {
          first = child;
        } else {
          previous.sibling = child;
        }
        keptFibers.add(child);
      } else {
        created.mode |= mounted.mode & HasViewTransitionMode;
        reuseOnlyChildren(root, mounted, created.pendingProps, created);
      }
    }
    previous = child;
    created = created.sibling;
  }
  return first;
}

function isSameKindOfMount(created: Fiber, mounted: Fiber): boolean {
  return (
    created.elementType === mounted.elementType &&
    // A type can have another tag once it has rendered. Without one, that's
    // what it is.
    (created.elementType !== null || created.tag === mounted.tag) &&
    (created.tag !== HostPortal ||
      created.stateNode.containerInfo === mounted.stateNode.containerInfo)
  );
}

function replaceCreatedChild(created: Fiber, mounted: Fiber): void {
  const flagsFromParent = Placement | PlacementDEV | Forked;
  mounted.pendingProps = mounted.memoizedProps;
  mounted.return = created.return;
  mounted.sibling = created.sibling;
  mounted.index = created.index;
  mounted.flags =
    (mounted.flags & ~flagsFromParent) | (created.flags & flagsFromParent);
  if (__DEV__) {
    mounted._debugOwner = created._debugOwner;
    mounted._debugStack = created._debugStack;
    mounted._debugTask = created._debugTask;
    mounted._debugInfo = created._debugInfo;
  }
}

// Other renders may have worked on some of these nodes since. Updates have to
// reach the fibers in this tree again. Renders start at the root, so if they
// didn't get to a node, they didn't get to anything in it either.
function connectToPermanent(tree: Fiber): void {
  const nodes = [tree];
  while (nodes.length > 0) {
    const node: Fiber = nodes.pop() as any;
    const permanent = node.alternate;
    if (permanent !== null && permanent.alternate !== node) {
      permanent.alternate = node;
      let child = node.child;
      // The others are permanent fibers.
      while (child !== null && child.renderId === node.renderId) {
        nodes.push(child);
        child = child.sibling;
      }
    }
  }
}

// Whether a new host node was created already, with everything that's in it. If
// something below changed, that has to be created again.
function hasUnmountedInstance(fiber: Fiber): boolean {
  return (
    (fiber.tag === HostComponent || fiber.tag === HostSingleton) &&
    fiber.alternate === null &&
    fiber.stateNode !== null
  );
}

// Whether addChildrenWithWork can find the children that the tree doesn't have
// yet, because they had no work when it was paused.
function canAddChildrenWithWork(
  workInProgress: Fiber,
  renderLanes: Lanes,
): boolean {
  const current = workInProgress.alternate;
  return (
    enablePermanentTree &&
    current !== null &&
    canRenderPartialChildren(current, renderLanes) &&
    !hasChangedProvider()
  );
}

export const RenderNormally = 0;
export const AlreadyComplete = 1;
export const ContinueWithChildren = 2;
export const RenderFromCurrent = 3;

// If a node changed since the render was first paused, remembers that this work
// includes that. New nodes can't have changed.
function markRenderedNow(
  root: FiberRoot,
  resumed: PausedRender,
  workInProgress: Fiber,
): void {
  const permanent = workInProgress.alternate;
  if (permanent !== null && root.changedNodes !== null) {
    const changes = root.changedNodes.get(permanent);
    if (
      changes !== undefined &&
      (changes.self > resumed.startedAt || changes.below > resumed.startedAt)
    ) {
      resumed.renderedAt.set(workInProgress, lastChange);
    }
  }
}

type HookSnapshots = WeakMap<Fiber, PausedHooks | null>;
type PausedHooks = {
  hooks: Hook | null,
  memoCache: MemoCache | null,
  updateLanes: Lanes,
  pendingProps: any,
  committedProps: any,
  flags: Flags,
  hookTypes: ?Array<HookType>,
  pass: number,
  type: mixed,
  // Snapshots of children by key or index. A boundary's primary and fallback
  // children share an index, so others of a different type follow in a list.
  children: Map<string | number, PausedHooks> | null,
  other: PausedHooks | null,
  // Snapshots this one replaced that were rendered for other update lanes or
  // props, since a memo cache is only reused by a render that matches it.
  replaced: PausedHooks | null,
  renderedProps: any,
};

function canHaveHooks(fiber: Fiber): boolean {
  return (
    fiber.tag === FunctionComponent ||
    fiber.tag === ForwardRef ||
    fiber.tag === SimpleMemoComponent
  );
}

function snapshot(fiber: Fiber, renderLanes: Lanes): PausedHooks {
  const isFunction = canHaveHooks(fiber);
  const queue: FunctionComponentUpdateQueue | null = isFunction
    ? (fiber.updateQueue as any)
    : null;
  const current =
    queue !== null && queue.memoCache !== null ? fiber.alternate : null;
  return {
    hooks: isFunction ? fiber.memoizedState : null,
    memoCache: queue === null ? null : queue.memoCache,
    updateLanes: getUpdateLanes(renderLanes),
    pendingProps: current === null ? null : fiber.pendingProps,
    committedProps: current === null ? null : current.memoizedProps,
    flags: fiber.flags & (StaticMask | MountLayoutDev | MountPassiveDev),
    hookTypes: __DEV__ ? fiber._debugHookTypes : null,
    pass: lastRenderId,
    type: fiber.elementType ?? fiber.tag,
    children: null,
    other: null,
    replaced: null,
    renderedProps: fiber.pendingProps,
  };
}

// Completed work stays on the paused tree. For components that need to
// restart, preserve the hooks before beginAgain resets the temporary fiber.
// A mount gets new state and refs, and the compiler doesn't compare those, so
// its cache could call old ones. Suspended mounts restore their hooks with
// the cache through findSuspendedRender instead.
export function keepMemoCache(fiber: Fiber, renderLanes: Lanes): void {
  const render = resumedRender;
  const current = fiber.alternate;
  if (
    render !== null &&
    canHaveHooks(fiber) &&
    fiber.updateQueue !== null &&
    current !== null &&
    // Otherwise it's from the current fiber, because it hasn't rendered yet.
    fiber.updateQueue !== current.updateQueue
  ) {
    const saved = snapshot(fiber, renderLanes);
    if (saved.memoCache !== null) render.hooks.set(fiber, saved);
  }
}

// A store can reschedule a skipped write after releasing its lane. Move the
// root's index so a child of the store reader can also reuse its work.
export function carrySuspendedHooks(
  from: LaneStorage,
  root: FiberRoot,
  lane: Lane,
): void {
  const key = getPermanentFiber(root.current);
  const index = from.get(key);
  if (index !== undefined) {
    getLaneStorage(pickArbitraryLaneIndex(lane)).set(key, {
      hooks: index.hooks,
      carried: lane,
    });
  }
}

// A fallback commit can outlive the paused tree. Index the same snapshots
// in its lane storage so that a retry can still reach them. A parent can
// create a promise that a child reads, so save the path up to the first
// ancestor already visited in this render.
function saveSuspendedHooks(
  render: PausedRender,
  source: Fiber,
  renderLanes: Lanes,
): void {
  const storages = getLaneStorageOfPosition();
  if (storages === null || currentRoot === null) return;
  const key = getPermanentFiber(currentRoot.current);
  let child: Fiber | null = null;
  let below: PausedHooks | null = null;
  for (let f: Fiber | null = source; f !== null; f = f.return) {
    const permanent = getPermanentFiber(f);
    // A sibling that suspended earlier in this pass already saved the path.
    const inPass = render.hooks.get(permanent);
    const previous =
      inPass != null && inPass.pass === lastRenderId
        ? inPass
        : findSnapshot(storages, key, permanent);
    const seen =
      previous !== null && previous.pass === lastRenderId && f !== source;
    let saved;
    if (seen && previous !== null) {
      saved = previous;
    } else {
      saved = snapshot(f, renderLanes);
      if (previous !== null) {
        saved.children = previous.children;
        if (previous.pass !== lastRenderId && previous.type === saved.type) {
          keepReplacedMemos(saved.hooks, previous.hooks);
          if (saved.memoCache !== null) {
            keepReplacedSnapshots(saved, previous);
          }
        }
      }
    }
    if (child !== null && child.alternate === null && below !== null) {
      let children = saved.children;
      if (children === null) children = saved.children = new Map();
      const position = getKeyOrIndex(child);
      let last = below;
      for (
        let n: PausedHooks | null | void = children.get(position);
        n != null;
        n = n.other
      ) {
        if (n.type !== below.type) {
          last.other = n;
          last = n;
        }
      }
      last.other = null;
      children.set(position, below);
    }
    render.hooks.set(permanent, saved);
    for (let s: HeldLaneStorage | null = storages; s !== null; s = s.next) {
      const index = s.storage.get(key);
      if (index === undefined) {
        s.storage.set(key, {hooks: render.hooks, carried: NoLane});
      } else if (index.hooks !== render.hooks) {
        index.hooks.set(permanent, saved);
      }
    }
    if (seen) break;
    below = saved;
    child = f;
  }
}

// An urgent update or a retry of the committed props and a newer Transition
// can both render a fiber that is waiting behind a fallback, and each replaces
// the other's snapshot. Keep the replaced memo value as the earlier entry readMemo
// checks, so each render still finds a value whose deps match its own.
function keepReplacedMemos(hook: Hook | null, replaced: Hook | null): void {
  while (hook !== null && replaced !== null) {
    if (
      hook.queue === null &&
      replaced.queue === null &&
      hook.baseState === null &&
      isMemoEntry(hook.memoizedState) &&
      isMemoEntry(replaced.memoizedState) &&
      hook.memoizedState !== replaced.memoizedState
    ) {
      hook.baseState = replaced.memoizedState;
    }
    hook = hook.next;
    replaced = replaced.next;
  }
}

// Keep one snapshot per set of update lanes and props, newest first, so a
// render for any of them can still find the memo cache it rendered with.
const MAX_REPLACED = 3;
function keepReplacedSnapshots(
  saved: PausedHooks,
  previous: PausedHooks,
): void {
  let last = saved;
  let count = 0;
  for (
    let other: PausedHooks | null = previous;
    other !== null && count < MAX_REPLACED;
    other = other.replaced
  ) {
    if (
      other.memoCache !== null &&
      (other.updateLanes !== saved.updateLanes ||
        !shallowEqual(other.renderedProps, saved.renderedProps))
    ) {
      last.replaced = other;
      last = other;
      count++;
    }
  }
  last.replaced = null;
}

function isMemoEntry(state: mixed): boolean {
  return Array.isArray(state) && state.length === 2 && Array.isArray(state[1]);
}

// New mounts, including a boundary's primary children, may have been
// recreated. Resolve their position once, starting at a known ancestor.
function lookup(storage: HookSnapshots, fiber: Fiber): PausedHooks | null {
  let node = fiber;
  let saved: PausedHooks | null | void = storage.get(node);
  if (saved !== undefined) return saved;
  const path: Array<Fiber> = [];
  let parent = node.return;
  while (saved === undefined && parent !== null) {
    path.push(node);
    node = getPermanentFiber(parent);
    parent = node.return;
    saved = storage.get(node);
  }
  for (let i = path.length - 1; i >= 0; i--) {
    const child = path[i];
    const type = child.elementType ?? child.tag;
    let n: PausedHooks | null | void =
      saved != null && saved.children !== null
        ? saved.children.get(getKeyOrIndex(child))
        : undefined;
    while (n != null && n.type !== type) n = n.other;
    saved = n ?? null;
    storage.set(child, saved);
  }
  return saved ?? null;
}

function findSnapshot(
  storages: HeldLaneStorage | null,
  key: Fiber,
  fiber: Fiber,
): PausedHooks | null {
  for (let s: HeldLaneStorage | null = storages; s !== null; s = s.next) {
    const index = s.storage.get(key);
    if (index !== undefined) {
      const saved = lookup(index.hooks, fiber);
      if (saved !== null) {
        return index.carried === NoLane
          ? saved
          : {...saved, updateLanes: index.carried};
      }
    }
  }
  return null;
}

export function findSuspendedRender(
  fiber: Fiber,
  renderLanes: Lanes,
): PausedHooks | null {
  const lanes = renderLanes & getLanesWithStorage();
  const root = currentRoot;
  if (
    root === null ||
    (lanes === NoLanes && getHeldLaneStorageInRender() === null)
  ) {
    return null;
  }
  return findSnapshot(
    getLaneStorageOfPosition(lanes),
    getPermanentFiber(root.current),
    getPermanentFiber(fiber),
  );
}

export function discardKeptMemoCache(fiber: Fiber): void {
  if (resumedRender !== null) resumedRender.hooks.delete(fiber);
}

export function getKeptMemoCache(fiber: Fiber): Array<Array<any>> | void {
  const saved = resumedRender !== null ? resumedRender.hooks.get(fiber) : null;
  return saved != null && saved.memoCache !== null
    ? saved.memoCache.data
    : undefined;
}

function getUpdateLanes(renderLanes: Lanes): Lanes {
  return removeLanes(renderLanes, RetryLanes | OffscreenLane);
}

export function canReuseMemoCache(
  saved: PausedHooks,
  current: Fiber | null,
  props: any,
  renderLanes: Lanes,
): boolean {
  if (current === null) return true;
  const committed = saved.committedProps;
  if (committed === null) return false;
  const updateLanes = getUpdateLanes(renderLanes);
  if (saved.updateLanes !== updateLanes) return false;
  const pending = saved.pendingProps;
  if (pending !== props && pending !== committed) {
    for (const key in {...props, ...pending}) {
      if (!is(props[key], pending[key]) && is(props[key], committed[key])) {
        return false;
      }
    }
  }
  const resumingTransition =
    includesOnlyTransitions(updateLanes) &&
    includesSomeLane(current.lanes, updateLanes);
  let hook = current.memoizedState;
  for (
    let prev = saved.hooks;
    prev !== null && hook !== null;
    prev = prev.next, hook = hook.next
  ) {
    const queue = hook.queue;
    if (queue === null || queue.lastRenderedReducer == null) continue;
    if (queue.pending !== null) return false;
    if (!is(queue.lastRenderedState, prev.memoizedState)) {
      const last = hook.baseQueue;
      if (!resumingTransition || (last !== null && last.lane === NoLane)) {
        return false;
      }
    }
  }
  return true;
}

// Called for each unit of work.
export function getResumedWorkStatus(workInProgress: Fiber): 0 | 1 | 2 | 3 {
  const root = currentRoot;
  const resumed = resumedRender;
  if (resumed === null || root === null) {
    return RenderNormally;
  }
  if (!keptFibers.delete(workInProgress)) {
    markRenderedNow(root, resumed, workInProgress);
    return RenderNormally;
  }
  const {incomplete, notStarted, renderedAt, startedAt} = resumed;
  if (childrenToReuse.size !== 0 && workInProgress.alternate !== null) {
    childrenToReuse.delete(workInProgress.alternate);
  }
  const changedNodes = root.changedNodes;
  const changes =
    changedNodes !== null
      ? changedNodes.get(getPermanentFiber(workInProgress))
      : undefined;
  const isIncomplete = incomplete.delete(workInProgress);
  const isNotStarted = notStarted.delete(workInProgress);
  const lastRendered = renderedAt.get(workInProgress);
  const since = lastRendered !== undefined ? lastRendered : startedAt;

  if (
    isNotStarted ||
    (changes !== undefined && changes.self > since) ||
    // A row before this one suspends now, so this one has to show its fallback.
    hasSuspenseListContext(suspenseStackCursor.current, ForceSuspenseFallback)
  ) {
    if (!isNotStarted) {
      collectChildrenToReuse(workInProgress);
    }
    renderedAt.set(workInProgress, lastChange);
    return RenderFromCurrent;
  }
  if (!isIncomplete && (changes === undefined || changes.below <= since)) {
    return AlreadyComplete;
  }
  let child = workInProgress.child;
  // Whether it shares its children with what was current then.
  const isShared = child !== null && child.renderId !== workInProgress.renderId;
  if (
    !canContinueInside(workInProgress) ||
    hasUnmountedInstance(workInProgress) ||
    // Something in an element that was updated without a fiber may need one now.
    hasDirectUpdates(workInProgress) ||
    ((isShared || hasPartialChildren(workInProgress)) &&
      !canAddChildrenWithWork(workInProgress, resumed.entangledLanes))
  ) {
    collectChildrenToReuse(workInProgress);
    renderedAt.set(workInProgress, lastChange);
    return RenderFromCurrent;
  }
  if (isShared) {
    child = null;
  }

  workInProgress.flags &= ~(
    // The lanes that this marked in the current tree may be gone.
    (DidPropagateContext | Incomplete | ShouldCapture)
  );
  while (child !== null) {
    keptFibers.add(child);
    if (lastRendered !== undefined && !renderedAt.has(child)) {
      renderedAt.set(child, lastRendered);
    }
    child = child.sibling;
  }
  return ContinueWithChildren;
}
