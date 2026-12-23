/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import type {Fiber, FiberRoot} from './ReactInternalTypes';
import type {Lanes} from './ReactFiberLane';

import {includesSomeLane} from './ReactFiberLane';
import {findCurrentFiberUsingSlowPath} from './ReactFiberTreeReflection';
import {
  FunctionComponent,
  ForwardRef,
  SimpleMemoComponent,
  SuspenseComponent,
  OffscreenComponent,
  ActivityComponent,
} from './ReactWorkTags';

// With enableSuspendedMemoReuse, the boundary that catches a suspension keeps
// the attempt it throws away: the hooks of each component between the one that
// suspended and the boundary. The next attempt at the same position resumes
// from them, the way a component that suspends is replayed in place once its
// data resolves. A render resumes an attempt of its own lanes, or any attempt
// once the boundary shows its fallback for it. An attempt is dropped when the
// boundary shows its content, or when its lanes are no longer pending before
// the boundary showed the fallback.
export type SuspendedAttempt = {
  root: FiberRoot,
  // The Suspense boundary or hidden Offscreen that caught, or null for the root.
  boundary: Fiber | null,
  lanes: Lanes,
  // The boundary has committed its fallback for this attempt.
  showedFallback: boolean,
  // A shallow copy of the fiber of the attempt.
  fiber: Fiber,
  // The hooks that were committed when it suspended.
  committedHooks: mixed,
};

let attempts: Array<SuspendedAttempt> = [];

export function hasSuspendedAttempts(): boolean {
  return attempts.length > 0;
}

export function saveSuspendedAttempt(
  root: FiberRoot,
  sourceFiber: Fiber,
  boundary: Fiber | null,
  lanes: Lanes,
): void {
  // Every component above the one that suspended is kept too, since a parent
  // often creates the promise that a child reads.
  for (let fiber: Fiber | null = sourceFiber; fiber !== null; fiber = fiber.return) {
    if (
      fiber.tag !== FunctionComponent &&
      fiber.tag !== ForwardRef &&
      fiber.tag !== SimpleMemoComponent
    ) {
      continue;
    }
    const attempt: SuspendedAttempt = {
      root,
      boundary,
      lanes,
      showedFallback: false,
      fiber: {...fiber},
      committedHooks:
        fiber.alternate !== null ? fiber.alternate.memoizedState : null,
    };
    // The new attempt replaces those it supersedes: of the same lanes, or ones
    // whose fallback is already showing. Others belong to other updates.
    // A fallback that already shows for an attempt still shows for this one.
    attempts = attempts.filter(a => {
      if (
        a.root === root &&
        (a.showedFallback || includesSomeLane(lanes, a.lanes)) &&
        isSamePosition(a.fiber, attempt.fiber)
      ) {
        attempt.showedFallback ||= a.showedFallback;
        return false;
      }
      return true;
    });
    attempts.push(attempt);
  }
}

export function findSuspendedAttempt(
  root: FiberRoot,
  workInProgress: Fiber,
  renderLanes: Lanes,
): SuspendedAttempt | null {
  for (let i = attempts.length - 1; i >= 0; i--) {
    const attempt = attempts[i];
    if (
      attempt.root === root &&
      (attempt.showedFallback || includesSomeLane(renderLanes, attempt.lanes)) &&
      isSamePosition(attempt.fiber, workInProgress)
    ) {
      return attempt;
    }
  }
  return null;
}

// Called after a commit, once the finished tree is current.
export function pruneSuspendedAttempts(
  root: FiberRoot,
  committedLanes: Lanes,
): void {
  if (attempts.length === 0) {
    return;
  }
  attempts = attempts.filter(attempt => {
    if (attempt.root !== root) {
      return true;
    }
    const committed = includesSomeLane(committedLanes, attempt.lanes);
    const boundary = getMountedBoundary(attempt);
    if (boundary === null) {
      return !committed && includesSomeLane(root.pendingLanes, attempt.lanes);
    }
    if (boundary.memoizedState === null) {
      // The boundary shows its content.
      return (
        !committed &&
        !attempt.showedFallback &&
        includesSomeLane(root.pendingLanes, attempt.lanes)
      );
    }
    if (committed) {
      attempt.showedFallback = true;
    }
    return attempt.showedFallback || includesSomeLane(root.pendingLanes, attempt.lanes);
  });
}

// The boundary of an attempt, or the nearest one above it if it never mounted
// (an inner boundary inside an outer one that suspended). Null for the root.
function getMountedBoundary(attempt: SuspendedAttempt): Fiber | null {
  for (let fiber = attempt.boundary; fiber !== null; fiber = fiber.return) {
    if (
      fiber.tag === SuspenseComponent ||
      fiber.tag === OffscreenComponent ||
      fiber.tag === ActivityComponent
    ) {
      const committed = getCommittedFiber(fiber);
      if (committed !== null) {
        attempt.boundary = committed;
        return committed;
      }
    }
  }
  attempt.boundary = null;
  return null;
}

function getCommittedFiber(fiber: Fiber): Fiber | null {
  try {
    return findCurrentFiberUsingSlowPath(fiber);
  } catch (error) {
    // It was never mounted, or it was deleted.
    return null;
  }
}

function isSamePosition(a: Fiber, b: Fiber): boolean {
  while (a !== b && a.alternate !== b) {
    if (
      a.tag !== b.tag ||
      a.elementType !== b.elementType ||
      a.key !== b.key ||
      (a.key === null && a.index !== b.index) ||
      a.return === null ||
      b.return === null
    ) {
      return false;
    }
    a = a.return;
    b = b.return;
  }
  return true;
}
