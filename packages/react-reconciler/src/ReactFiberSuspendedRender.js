/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

// A paused render keeps whole subtrees. A component that actually suspended
// still needs to run, and its hooks may also be needed after a fallback
// commits or a fresh render replaces the paused tree. Match those attempts
// by permanent fiber and the lane storage that is still live on the retry.
import type {
  Fiber,
  HookType,
  LaneStorage,
  MemoCache,
} from './ReactInternalTypes';
import type {FunctionComponentUpdateQueue, Hook} from './ReactFiberHooks';
import type {Lane, Lanes} from './ReactFiberLane';
import type {Flags} from './ReactFiberFlags';
import type {HeldLaneStorage} from './ReactFiberLaneStorage';
import is from 'shared/objectIs';
import {getPermanentFiber, getKeyOrIndex} from './ReactFiberPermanentFiber';
import {getEntangledRenderLanes} from './ReactFiberWorkLoop';
import {
  FunctionComponent,
  ForwardRef,
  SimpleMemoComponent,
} from './ReactWorkTags';
import {
  NoLane,
  NoLanes,
  RetryLanes,
  OffscreenLane,
  pickArbitraryLaneIndex,
  includesOnlyTransitions,
  includesSomeLane,
  removeLanes,
} from './ReactFiberLane';
import {
  NoFlags,
  StaticMask as StaticMaskEffect,
  MountLayoutDev as MountLayoutDevEffect,
  MountPassiveDev as MountPassiveDevEffect,
} from './ReactFiberFlags';
import {
  getLaneStorageOfPosition,
  getLaneStorage,
  peekLaneStorage,
  getOwnLanesInRender,
  getHeldLaneStorageInRender,
  getLanesWithStorage,
} from './ReactFiberLaneStorage';

type SuspendedRender = {
  pass: number,
  hooks: Hook | null,
  memoCache: MemoCache | null,
  updateLanes: Lanes,
  pendingProps: any,
  committedProps: any,
  flags: Flags,
  hookTypes: ?Array<HookType>,
  // The storage that was live when it was saved. It can be reused while one
  // of them still is.
  storages: HeldLaneStorage,
  // The attempts of its children by type, then key or index. The primary and
  // fallback children of a boundary share an index.
  children: Map<mixed, Map<mixed, SuspendedRender>> | null,
  // An attempt of another render at this position, like another Transition.
  next: SuspendedRender | null,
};

// Lanes whose storage may have saved renders, so that a render that never
// suspended skips the lookup. A bit can outlive its storage; that only costs a
// lookup.
let lanesWithSavedRenders: Lanes = NoLanes;
// A completed update always has a permanent node. Only mounts need to
// match by position. Keep snapshots off the fibers and out of their copies.
const attempts: WeakMap<Fiber, SuspendedRender | null> = new WeakMap();

// A store moves a write that a commit skipped into a new lane. That lane's
// storage then stands in for the storage the write's suspended render was
// saved in, with the update lanes it processed.
type CarriedRender = {storage: LaneStorage, updateLanes: Lanes};
const carriedRenders: WeakMap<
  LaneStorage,
  Array<CarriedRender>,
> = new WeakMap();
let hasCarriedRenders = false;

export function carrySuspendedRenders(fiber: Fiber, lane: Lane): void {
  const attempt = getAttemptOf(fiber);
  if (attempt == null) {
    return;
  }
  const from = attempt.storages.storage;
  // Storage that is still live is found directly.
  let lanes = getLanesWithStorage();
  while (lanes !== NoLanes) {
    const index = pickArbitraryLaneIndex(lanes);
    lanes &= ~(1 << index);
    if (peekLaneStorage(index) === from) return;
  }
  const index = pickArbitraryLaneIndex(lane);
  const to = getLaneStorage(index);
  let carried = carriedRenders.get(to);
  if (carried === undefined) {
    carried = [];
    carriedRenders.set(to, carried);
  }
  carried.push({storage: from, updateLanes: attempt.updateLanes});
  hasCarriedRenders = true;
  lanesWithSavedRenders |= lane;
}

// The update lanes of the render a lane carries for this attempt, if any.
function getCarriedUpdateLanes(
  attempt: SuspendedRender,
  index: number,
): Lanes | null {
  const own = peekLaneStorage(index);
  const carried = own === null ? undefined : carriedRenders.get(own);
  if (carried === undefined) return null;
  for (let s = attempt.storages; s != null; s = s.next) {
    for (let i = 0; i < carried.length; i++) {
      if (carried[i].storage === s.storage) return carried[i].updateLanes;
    }
  }
  return null;
}

// Paused work and fresh work have different temporary fibers. Both read
// the latest attempts from the same permanent node.
export function getAttemptOf(fiber: Fiber): SuspendedRender | null | void {
  return attempts.get(getPermanentFiber(fiber));
}

function createAttempt(storages: HeldLaneStorage): SuspendedRender {
  return {
    pass: 0,
    hooks: null,
    memoCache: null,
    updateLanes: NoLanes,
    pendingProps: null,
    committedProps: null,
    flags: NoFlags,
    hookTypes: null,
    storages,
    children: null,
    next: null,
  };
}

function getChildAttempts(
  attempt: SuspendedRender,
  child: Fiber,
  create: boolean,
): Map<mixed, SuspendedRender> | void {
  const type = child.elementType === null ? child.tag : child.elementType;
  let children = attempt.children;
  if (children === null) {
    if (!create) return;
    children = attempt.children = new Map();
  }
  let ofType = children.get(type);
  if (ofType === undefined && create) {
    ofType = new Map();
    children.set(type, ofType);
  }
  return ofType;
}

// Attempts of other renders kept on a fiber, like other Transitions. Older
// ones are dropped, so a fiber keeps a bounded amount.
const MAX_ATTEMPTS = 4;

export function saveSuspendedRenders(
  sourceFiber: Fiber,
  renderAttempt: number,
): void {
  const storages = getLaneStorageOfPosition();
  if (storages === null) return;
  const storage = storages.storage;
  const updateLanes = getUpdateLanes();
  lanesWithSavedRenders |= getOwnLanesInRender();
  let child: Fiber | null = null;
  let childAttempt: SuspendedRender | null = null;
  for (let f: Fiber | null = sourceFiber; f !== null; f = f.return) {
    const previous = getAttemptOf(f) ?? null;
    const isFunction =
      f.tag === FunctionComponent ||
      f.tag === ForwardRef ||
      f.tag === SimpleMemoComponent;
    const hooks = isFunction ? f.memoizedState : null;
    const queue: FunctionComponentUpdateQueue | null = isFunction
      ? (f.updateQueue as any)
      : null;
    const memoCache = queue === null ? null : queue.memoCache;
    const isSameStorage =
      previous !== null && previous.storages.storage === storage;
    let attempt: SuspendedRender;
    let isSaved = false;
    if (
      isSameStorage &&
      previous !== null &&
      (hooks === null && memoCache === null
        ? previous.hooks === null && previous.memoCache === null
        : f !== sourceFiber &&
          previous.hooks === hooks &&
          previous.memoCache === memoCache &&
          previous.updateLanes === updateLanes)
    ) {
      // Saved earlier in this storage. For a component, by a sibling that
      // suspended in this render, with its ancestors.
      attempt = previous;
      isSaved = f !== sourceFiber && previous.pass === renderAttempt;
    } else {
      attempt = createAttempt(storages);
      if (hooks !== null || memoCache !== null) {
        const current = memoCache !== null ? f.alternate : null;
        attempt.hooks = hooks;
        attempt.memoCache = memoCache;
        attempt.updateLanes = updateLanes;
        attempt.pendingProps = current !== null ? f.pendingProps : null;
        attempt.committedProps =
          current !== null ? current.memoizedProps : null;
        attempt.flags =
          f.flags &
          (StaticMaskEffect | MountLayoutDevEffect | MountPassiveDevEffect);
        attempt.hookTypes = __DEV__ ? f._debugHookTypes : null;
      }
      // Replace the attempt saved in this storage, keeping the children saved
      // under it, and keep a few saved in other storage, newest first.
      let last: SuspendedRender = attempt;
      let count = 1;
      for (let a = previous; a !== null; a = a.next) {
        if (a.storages.storage === storage) {
          attempt.children = a.children;
        } else if (count < MAX_ATTEMPTS) {
          const copy: SuspendedRender = {...a, next: null};
          last.next = copy;
          last = copy;
          count++;
        }
      }
    }
    attempt.pass = renderAttempt;
    attempts.set(getPermanentFiber(f), attempt);
    if (child !== null && child.alternate === null && childAttempt !== null) {
      // The next attempt may get a new fiber here, so find it by position.
      const ofType: Map<mixed, SuspendedRender> = getChildAttempts(
        attempt,
        child,
        true,
      ) as any;
      ofType.set(getKeyOrIndex(child), childAttempt);
    }
    if (isSaved) break;
    child = f;
    childAttempt = attempt;
  }
}

function getReusable(
  attempt: SuspendedRender | null | void,
): SuspendedRender | null {
  const held = getHeldLaneStorageInRender();
  const ownLanes = getOwnLanesInRender();
  for (let a = attempt; a != null; a = a.next) {
    if (a.hooks === null && a.memoCache === null) continue;
    for (let s = a.storages; s != null; s = s.next) {
      const storage = s.storage;
      for (let h = held; h !== null; h = h.next) {
        if (h.storage === storage) return a;
      }
      let remaining = ownLanes;
      while (remaining !== NoLanes) {
        const index = pickArbitraryLaneIndex(remaining);
        remaining &= ~(1 << index);
        if (peekLaneStorage(index) === storage) return a;
      }
    }
    if (hasCarriedRenders) {
      let remaining = ownLanes;
      while (remaining !== NoLanes) {
        const index = pickArbitraryLaneIndex(remaining);
        remaining &= ~(1 << index);
        if (getCarriedUpdateLanes(a, index) !== null) return a;
      }
    }
  }
  return null;
}

export function findSuspendedRender(
  fiber: Fiber,
  renderLanes: Lanes,
): SuspendedRender | null {
  lanesWithSavedRenders &= getLanesWithStorage();
  if (
    getHeldLaneStorageInRender() === null &&
    (lanesWithSavedRenders & renderLanes) === NoLanes
  ) {
    return null;
  }
  // Climb to the nearest fiber that knows its attempt. A fiber may be new at
  // the position of one that was saved: a mount, or the primary children of
  // a boundary that showed its fallback. Those are matched by position.
  let path: Array<Fiber> | null = null;
  let f: Fiber = fiber;
  let attempt = getAttemptOf(f);
  let parent = f.return;
  while (attempt === undefined && parent !== null) {
    if (path === null) path = [];
    path.push(f);
    f = parent;
    parent = f.return;
    attempt = getAttemptOf(f);
  }
  if (path !== null) {
    for (let i = path.length - 1; i >= 0; i--) {
      const child = path[i];
      let match;
      for (let a = attempt; a != null; a = a.next) {
        const ofType = getChildAttempts(a, child, false);
        match =
          ofType === undefined ? undefined : ofType.get(getKeyOrIndex(child));
        if (match !== undefined) break;
      }
      attempt = match ?? null;
      attempts.set(getPermanentFiber(child), attempt);
    }
  }
  return getReusable(attempt);
}

function getUpdateLanes(): Lanes {
  return removeLanes(getEntangledRenderLanes(), RetryLanes | OffscreenLane);
}

export function canReuseMemoCache(
  saved: SuspendedRender,
  current: Fiber | null,
  props: any,
): boolean {
  if (current === null) return true;
  const committed = saved.committedProps;
  if (committed === null) return false;
  const updateLanes = getUpdateLanes();
  let resumedLanes = saved.updateLanes;
  if (resumedLanes !== updateLanes) {
    // A write the store moved to a new lane processes the same updates.
    if (
      !hasCarriedRenders ||
      updateLanes === NoLanes ||
      (updateLanes & (updateLanes - 1)) !== NoLanes ||
      getCarriedUpdateLanes(saved, pickArbitraryLaneIndex(updateLanes)) !==
        resumedLanes
    ) {
      return false;
    }
    resumedLanes = updateLanes;
  }
  const pending = saved.pendingProps;
  if (pending !== props && pending !== committed) {
    for (const key in {...props, ...pending}) {
      if (!is(props[key], pending[key]) && is(props[key], committed[key])) {
        return false;
      }
    }
  }
  const resumingTransition =
    includesOnlyTransitions(resumedLanes) &&
    includesSomeLane(current.lanes, resumedLanes);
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
