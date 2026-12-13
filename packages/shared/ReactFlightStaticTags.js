/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

// Tags that are not rendered in place by Fizz (hoistables / document-level),
// have special hydration or form handling, or switch the format context.
export const nonStubbableTags: Set<string> = new Set([
  'html',
  'head',
  'body',
  'title',
  'meta',
  'link',
  'style',
  'script',
  'base',
  'noscript',
  'template',
  'svg',
  'math',
  'input',
  'textarea',
  'select',
  'option',
  'form',
  'button',
  'iframe',
  'object',
  'img',
  'video',
  'audio',
  'source',
  'track',
  'dialog',
  'details',
]);
