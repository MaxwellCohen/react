/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @emails react-core
 * @jest-environment node
 */

'use strict';

// The Flight fuzz cases with enableFlightHTMLFirst on: through a tee without
// the option, which must not change anything, and through a tee with the
// htmlFirst option that SSR renders with. Either way SSR must read exactly
// what the model holds.
jest.mock('shared/ReactFeatureFlags', () => ({
  ...jest.requireActual('shared/ReactFeatureFlags'),
  enableFlightHTMLFirst: true,
  enableFlightTee: true,
}));

global.__FLIGHT_FUZZ_HOSTS__ = ['tee', 'html-first'];
// Server Components render static markup that htmlFirst can stub.
global.__FLIGHT_FUZZ_STATIC_MARKUP__ = true;

require('./ReactFlightFuzz-test');

// Without stubs, the html-first host would only repeat the tee host.
afterAll(() => {
  expect(global.__FLIGHT_FUZZ_STUBS__).toBeGreaterThan(0);
});
