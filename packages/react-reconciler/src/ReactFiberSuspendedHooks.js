/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import type {Fiber, LaneStorage} from './ReactInternalTypes';
import type {Hook, FunctionComponentUpdateQueue} from './ReactFiberHooks';

import {NoLanes} from './ReactFiberLane';
import {
  getHeldLaneStorageInRender,
  getLanesWithStorage,
  getLaneStorageOfPosition,
  getOwnLanesInRender,
} from './ReactFiberLaneStorage';
import {getPermanentFiber} from './ReactFiberPermanentFiber';
import {
  ForwardRef,
  FunctionComponent,
  SimpleMemoComponent,
} from './ReactWorkTags';

// What a component had rendered with when it, or something in it, suspended.
export type SuspendedAttempt = {
  props: any,
  hooks: Hook | null,
  memoCache: Array<Array<any>> | null,
  hookTypes: any,
};

type Position = {
  type: mixed,
  attempts: Array<SuspendedAttempt> | null,
  children: Map<any, Position> | null,
};

// A component can suspend once in each pass of a render that updates its state.
const MAX_ATTEMPTS = 25;

// The attempts are in lane storage, like the entries of `cache()`. So they're
// there until the update commits, or what the boundary waits for is shown. A
// mount has no permanent fiber yet, so it goes by its path from the root.
function getPosition(
  storage: LaneStorage,
  fiber: Fiber,
  isMount: boolean,
  create: boolean,
): Position | null {
  let positions: any = storage;
  let key: any;
  if (isMount && fiber.return !== null) {
    const parent = getPosition(storage, fiber.return, true, create);
    if (parent === null) {
      return null;
    }
    positions = parent.children;
    if (positions === null) {
      if (!create) {
        return null;
      }
      positions = parent.children = new Map();
    }
    // The tag tells the content of a boundary from its fallback.
    key = fiber.key !== null ? fiber.key : fiber.index * 64 + fiber.tag;
  } else {
    key = getPermanentFiber(fiber);
  }
  let position: Position | void = positions.get(key);
  if (position === undefined || position.type !== fiber.elementType) {
    if (!create) {
      return null;
    }
    position = {type: fiber.elementType, attempts: null, children: null};
    positions.set(key, position);
  }
  return position;
}

export function getSuspendedAttempts(
  fiber: Fiber,
): Array<SuspendedAttempt> | null {
  if (
    getHeldLaneStorageInRender() !== null ||
    (getOwnLanesInRender() & getLanesWithStorage()) !== NoLanes
  ) {
    let list = getLaneStorageOfPosition();
    while (list !== null) {
      const position = getPosition(
        list.storage,
        fiber,
        !fiber.alternate,
        false,
      );
      if (position !== null && position.attempts !== null) {
        return position.attempts;
      }
      list = list.next;
    }
  }
  return null;
}

export function getAttempt(fiber: Fiber, props: any): SuspendedAttempt {
  const queue: FunctionComponentUpdateQueue | null = fiber.updateQueue as any;
  return {
    props,
    hooks: fiber.memoizedState,
    memoCache: queue && queue.memoCache ? queue.memoCache.data : null,
    hookTypes: __DEV__ ? fiber._debugHookTypes : null,
  };
}

// Saves the hooks of a component that suspends, and of its parents that have
// rendered. They render again too if a boundary goes back to what's committed.
export function saveSuspendedAttempts(suspended: Fiber): void {
  let fiber: Fiber | null = suspended;
  while (fiber !== null) {
    const current = fiber.alternate;
    if (
      (fiber.tag === FunctionComponent ||
        fiber.tag === ForwardRef ||
        fiber.tag === SimpleMemoComponent) &&
      (current === null ||
        current.memoizedState !== fiber.memoizedState ||
        current.updateQueue !== fiber.updateQueue)
    ) {
      const attempt = getAttempt(fiber, fiber.pendingProps);
      const attempts = getSuspendedAttempts(fiber) || [];
      if (
        fiber !== suspended &&
        attempts.length > 0 &&
        attempts[0].hooks === attempt.hooks &&
        attempts[0].memoCache === attempt.memoCache
      ) {
        // Something else in it suspended, and saved the rest.
        return;
      }
      if (attempts.unshift(attempt) > MAX_ATTEMPTS) {
        attempts.pop();
      }
      let list = getLaneStorageOfPosition();
      while (list !== null) {
        const position: any = getPosition(list.storage, fiber, !current, true);
        position.attempts = attempts;
        list = list.next;
      }
    }
    fiber = fiber.return;
  }
}
