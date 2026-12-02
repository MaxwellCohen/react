/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @emails react-core
 * @jest-environment ./scripts/jest/ReactDOMServerIntegrationEnvironment
 */

'use strict';

// Evaluates the real $RP runtime string (what the server inlines) in jsdom, which has no
// native <template for> support, so this is the polyfill path.

let JSDOM;
let patchDeclarativeBoundaries;
let hoistDeclarativePatchStyles;
let upgradeToViewTransitions;

describe('$RP runtime (polyfill path)', () => {
  let window;
  let document;

  beforeEach(() => {
    JSDOM = require('jsdom').JSDOM;
    const strings = require('react-dom-bindings/src/server/fizz-instruction-set/ReactDOMFizzInstructionSetInlineCodeStrings');
    patchDeclarativeBoundaries = strings.patchDeclarativeBoundaries;
    hoistDeclarativePatchStyles = strings.hoistDeclarativePatchStyles;
    // $RP reveals with $RV, so it is upgraded like the script path.
    upgradeToViewTransitions = strings.completeBoundaryUpgradeToViewTransitions;
    const jsdom = new JSDOM(
      '<!DOCTYPE html><html><head></head><body></body></html>',
      {runScripts: 'outside-only', pretendToBeVisual: true},
    );
    window = jsdom.window;
    document = window.document;
    // Base bootstrap only — the style helper is installed by tests that need it,
    // matching the server emitting $RPH only when a patch requires it.
    window.eval(patchDeclarativeBoundaries);
  });

  function pending(name, fallback) {
    return (
      '<!--$?--><?start name="' + name + '">' + fallback + '<?end><!--/$-->'
    );
  }

  // The <script>$RP()</script> the server writes after the shell and after every
  // group of patches.
  function call() {
    const script = document.createElement('script');
    document.body.appendChild(script);
    Object.defineProperty(document, 'currentScript', {
      value: script,
      configurable: true,
    });
    window.$RP();
  }

  function shell(html) {
    document.body.innerHTML = html;
    call();
  }

  // Appends to the body like the parser does while it streams.
  function stream(html) {
    const template = document.createElement('template');
    template.innerHTML = html;
    while (template.content.firstChild) {
      document.body.appendChild(template.content.firstChild);
    }
  }

  // A group that ends with <script>$RP()</script>: queues every patch before it. A
  // shell time far in the past makes the throttle reveal on the next timer.
  function patch(html) {
    stream(html);
    window.$RT = -1e6;
    call();
    jest.runOnlyPendingTimers();
  }

  // Drops the markers like a native patch does, for assertions on visible content.
  function visible() {
    return document.body.innerHTML.replace(
      /<!--[^>]*-->|<script><\/script>/g,
      '',
    );
  }

  it('replaces the fallback range with the template content', () => {
    shell('<p>before</p>' + pending('B:a', '<i>fallback</i>') + '<p>after</p>');
    patch('<template for="B:a"><b>done</b></template>');
    expect(visible()).toBe('<p>before</p><b>done</b><p>after</p>');
    expect(document.body.innerHTML).toContain('<!--$--><b>done</b><!--/$-->');
    expect(document.querySelectorAll('template').length).toBe(0);
  });

  it('leaves a patch alone until it is called', () => {
    shell(pending('B:a', 'fa') + pending('B:b', 'fb'));
    patch('<template for="B:a">A</template>');
    // Not followed by a call yet: it may still be parsing.
    stream('<template for="B:b">B</template>');
    jest.runOnlyPendingTimers();
    expect(visible()).toBe('Afb<template for="B:b">B</template>');
    patch('');
    expect(visible()).toBe('AB');
  });

  it('marks a queued boundary so React does not client render it', () => {
    shell(pending('B:a', 'fa'));
    window.$RT = window.performance.now();
    stream('<template for="B:a">A</template>');
    call();
    expect(document.body.firstChild.data).toBe('$~');
    expect(document.body.textContent).toBe('fa');
  });

  it('leaves the marker of a boundary that errored on the server to React', () => {
    shell(pending('B:a', 'fa') + pending('B:b', 'fb'));
    stream('<template data-rcr id="E:B:a" data-dgst="digest"></template>');
    call();
    jest.runOnlyPendingTimers();
    // React finds the marker by its id, with the details, and client renders the
    // boundary. See ReactDOMFizzDeclarativePatching-test.
    expect(document.getElementById('E:B:a').dataset.dgst).toBe('digest');
    expect(document.body.textContent).toBe('fafb');
  });

  it('queues the patches that were parsed before it was set up', () => {
    document.body.innerHTML =
      pending('B:a', 'fa') + '<template for="B:a">A</template>';
    window.$RT = -1e6;
    call();
    jest.runOnlyPendingTimers();
    expect(visible()).toBe('A');
  });

  it('finds the patches of a group between nodes that something else added', () => {
    shell(pending('B:a', 'fa') + pending('B:b', 'fb'));
    patch('');
    stream(
      '<template for="B:a">A</template><script></script><div></div><template for="B:b">B</template>',
    );
    patch('');
    expect(document.body.textContent).toBe('AB');
  });

  it('drops a template whose boundary was removed instead of replacing other content', () => {
    // React client rendered B:a: it removed the range with its markers.
    shell(pending('B:a', 'fb-a') + pending('B:b', 'fb-b') + '<p>after</p>');
    const body = document.body;
    while (body.firstChild.data !== '/$') {
      body.removeChild(body.firstChild);
    }
    body.removeChild(body.firstChild);
    patch(
      '<template for="B:a">evil</template><template for="B:b">good</template>',
    );
    expect(visible()).toBe('good<p>after</p>');
    expect(document.querySelectorAll('template').length).toBe(0);
  });

  it('drops a template for a boundary that is no longer pending', () => {
    shell(pending('B:a', 'shown'));
    // React rendered the boundary on the client in the meantime.
    document.body.firstChild.data = '$';
    patch('<template for="B:a">late</template>');
    expect(visible()).toBe('shown');
    expect(document.querySelectorAll('template').length).toBe(0);
  });

  it('drops a second template for the same boundary', () => {
    shell(pending('B:a', 'fa'));
    patch('<template for="B:a">first</template>');
    patch('<template for="B:a">second</template>');
    expect(visible()).toBe('first');
    expect(document.querySelectorAll('template').length).toBe(0);
  });

  it('leaves the markers and templates of the page alone', () => {
    shell('<?start name="mine">theirs<?end>' + pending('B:a', 'fa'));
    const marker = document.body.firstChild;
    patch('<template for="mine">no</template><template for="B:a">A</template>');
    expect(document.body.firstChild).toBe(marker);
    expect(document.body.textContent).toBe('theirsA');
    expect(document.querySelectorAll('template[for="mine"]').length).toBe(1);
  });

  it('leaves a template alone when its id was never a boundary of React', () => {
    // The page uses <template for> itself, with a name that looks like one of ours.
    shell('<p>keep</p><?start name="B:1">theirs<?end>' + pending('B:a', 'fa'));
    patch(
      '<template for="B:1">page</template><template for="B:2">page</template>' +
        '<template for="B:a">A</template>',
    );
    expect(document.body.textContent).toBe('keeptheirsA');
    // Both are still there for the page (or the parser) to apply.
    expect(document.querySelectorAll('template[for="B:1"]').length).toBe(1);
    expect(document.querySelectorAll('template[for="B:2"]').length).toBe(1);
    expect(document.body.innerHTML).toContain('<!--?start name="B:1"-->');
  });

  it('patches a group of boundaries, a child inside the content of its parent', () => {
    shell(pending('B:1', 'fb-p'));
    patch(
      '<template for="B:1">[' +
        pending('B:2', 'fb-c') +
        ']</template>' +
        '<template for="B:2">child</template>',
    );
    expect(visible()).toBe('[child]');
    expect(document.querySelectorAll('template').length).toBe(0);
  });

  it('patches a child that completes after its parent was revealed', () => {
    shell(pending('B:1', 'fb-p'));
    patch('<template for="B:1">[' + pending('B:2', 'fb-c') + ']</template>');
    expect(visible()).toBe('[fb-c]');
    patch('<template for="B:2">child</template>');
    expect(visible()).toBe('[child]');
  });

  it('is a no-op when the browser already applied the patch', () => {
    // Native support consumes the template and the markers.
    shell('<!--$?-->done<!--/$-->');
    const before = document.body.innerHTML;
    patch('');
    // Only the script of the call was added.
    expect(document.body.innerHTML).toBe(before + '<script></script>');
  });

  it('takes a processing instruction marker away from the parser', () => {
    // What a browser with native support parses <?start name="B:a"> as.
    document.body.innerHTML = '<!--$?-->fb<!--/$-->';
    const start = document.createProcessingInstruction('start', 'name="B:a"');
    const end = document.createProcessingInstruction('end', '');
    document.body.insertBefore(start, document.body.childNodes[1]);
    document.body.insertBefore(end, document.body.lastChild);
    call();
    // A comment is not a target for a <template for>, and it still has the name
    // that React reads when the boundary errors.
    expect(start.parentNode).toBe(null);
    expect(end.parentNode).toBe(null);
    expect(document.body.innerHTML).toBe(
      '<!--$?--><!--?start name="B:a"-->fb<!--?end --><!--/$--><script></script>',
    );
    patch('<template for="B:a">done</template>');
    expect(visible()).toBe('done');
  });

  it('inserts the children of the <svg> wrapper in the SVG namespace', () => {
    shell('<svg>' + pending('B:a', '<circle r="1"></circle>') + '</svg>');
    const svg = document.querySelector('svg');
    patch(
      '<template data-rpf="B:a"><svg><circle r="2"></circle></svg></template>',
    );
    expect(document.querySelector('svg')).toBe(svg);
    expect(document.querySelectorAll('svg').length).toBe(1);
    expect(visible()).toBe('<svg><circle r="2"></circle></svg>');
    const circle = document.querySelector('circle');
    expect(circle.namespaceURI).toBe('http://www.w3.org/2000/svg');
  });

  it('keeps a boundary inside wrapped SVG content patchable', () => {
    shell('<svg>' + pending('B:a', '<circle r="1"></circle>') + '</svg>');
    patch(
      '<template data-rpf="B:a"><svg><g>' +
        pending('B:b', '<circle r="2"></circle>') +
        '</g></svg></template>',
    );
    patch(
      '<template data-rpf="B:b"><svg><circle r="3"></circle></svg></template>',
    );
    expect(visible()).toBe('<svg><g><circle r="3"></circle></g></svg>');
    expect(document.querySelector('circle').namespaceURI).toBe(
      'http://www.w3.org/2000/svg',
    );
  });

  it('keeps <image> inside the <svg> wrapper an SVG element', () => {
    shell('<svg>' + pending('B:a', '<circle r="1"></circle>') + '</svg>');
    patch(
      '<template data-rpf="B:a"><svg><g><image href="a.png"></image><foreignObject><img src="b.png"></foreignObject></g></svg></template>',
    );
    const image = document.querySelector('svg image');
    expect(image.namespaceURI).toBe('http://www.w3.org/2000/svg');
    expect(image.getAttribute('href')).toBe('a.png');
    expect(document.querySelectorAll('img').length).toBe(1);
  });

  it('hoists late styles to their precedence position in the head', () => {
    window.eval(hoistDeclarativePatchStyles);
    document.head.innerHTML =
      '<style data-precedence="a" data-href="x">x{}</style>' +
      '<style data-precedence="b" data-href="y">y{}</style>';
    shell(pending('B:a', 'fallback'));
    patch(
      '<template for="B:a"><style data-precedence="a" data-href="z">z{}</style><p>hi</p></template>',
    );
    expect(
      Array.from(document.head.children).map(n => n.getAttribute('data-href')),
    ).toEqual(['x', 'z', 'y']);
    expect(visible()).toBe('<p>hi</p>');
  });

  it('applies a patch that only it can apply, which the parser is not given', () => {
    window.eval(hoistDeclarativePatchStyles);
    shell('<svg>' + pending('B:a', '<circle r="1"></circle>') + '</svg>');
    patch(
      '<template data-rpf="B:a"><style data-precedence="a" data-href="z">z{}</style><svg><circle r="2"></circle></svg></template>',
    );
    expect(visible()).toBe('<svg><circle r="2"></circle></svg>');
    expect(document.querySelector('circle').namespaceURI).toBe(
      'http://www.w3.org/2000/svg',
    );
    expect(document.querySelectorAll('template').length).toBe(0);
  });

  describe('late stylesheets', () => {
    const sheet = (href, precedence, media) =>
      '<link rel="stylesheet" href="' +
      href +
      '" data-precedence="' +
      precedence +
      '"' +
      (media ? ' media="' + media + '"' : '') +
      ' blocking="render">';

    const hrefs = () =>
      Array.from(document.head.children).map(
        n => n.getAttribute('href') || n.getAttribute('data-href'),
      );

    async function loaded(href, type) {
      document
        .querySelector('link[href="' + href + '"]')
        .dispatchEvent(new window.Event(type || 'load'));
      // Promise.all, and the reaction that queues the patches.
      for (let i = 0; i < 5; i++) {
        await Promise.resolve();
      }
      window.$RT = -1e6;
      jest.runOnlyPendingTimers();
    }

    beforeEach(() => {
      window.eval(hoistDeclarativePatchStyles);
      window.matchMedia = query => ({matches: query !== 'print'});
      document.head.innerHTML =
        sheet('a.css', 'a') +
        '<style data-precedence="b" data-href="b">b{}</style>';
    });

    it('moves a stylesheet to its precedence and waits for it to load', async () => {
      shell(pending('B:a', 'fa'));
      patch(sheet('a2.css', 'a') + '<template for="B:a">A</template>');
      expect(hrefs()).toEqual(['a.css', 'a2.css', 'b']);
      expect(document.body.querySelector('link')).toBe(null);
      // Not revealed and not client rendered while the stylesheet loads.
      expect(document.body.textContent).toBe('fa');
      expect(document.body.firstChild.data).toBe('$?');
      await loaded('a2.css');
      expect(visible()).toBe('A');
    });

    it('puts a new precedence behind every other', async () => {
      shell(pending('B:a', 'fa'));
      patch(sheet('c.css', 'c') + '<template for="B:a">A</template>');
      expect(hrefs()).toEqual(['a.css', 'b', 'c.css']);
      await loaded('c.css');
      expect(visible()).toBe('A');
    });

    it('reveals when a stylesheet fails to load', async () => {
      shell(pending('B:a', 'fa'));
      patch(sheet('a2.css', 'a') + '<template for="B:a">A</template>');
      await loaded('a2.css', 'error');
      expect(visible()).toBe('A');
    });

    it('does not wait for a stylesheet whose media does not match', () => {
      shell(pending('B:a', 'fa'));
      patch(
        sheet('print.css', 'a', 'print') + '<template for="B:a">A</template>',
      );
      expect(hrefs()).toEqual(['a.css', 'print.css', 'b']);
      expect(visible()).toBe('A');
    });

    it('keeps the order of patches behind one that waits for a stylesheet', async () => {
      shell(pending('B:1', 'fp'));
      patch(
        sheet('a2.css', 'a') +
          '<template for="B:1">[' +
          pending('B:2', 'fc') +
          ']</template>',
      );
      // The patch of the child arrives while the parent still waits.
      patch('<template for="B:2">child</template>');
      expect(document.body.textContent).toBe('fp');
      await loaded('a2.css');
      expect(visible()).toBe('[child]');
      expect(document.querySelectorAll('template').length).toBe(0);
    });

    it('keeps a stylesheet that already applies until its copy has loaded', async () => {
      // No moveBefore here, so moving the link would load it again and leave what the
      // parser already revealed without its styles in the meantime.
      document.body.innerHTML = sheet('a2.css', 'a') + pending('B:a', 'fa');
      const applied = document.body.firstChild;
      Object.defineProperty(applied, 'sheet', {value: {}});
      call();
      patch('<template for="B:a">A</template>');
      expect(hrefs()).toEqual(['a.css', 'a2.css', 'b']);
      expect(applied.parentNode).toBe(document.body);
      await loaded('a2.css');
      expect(applied.parentNode).toBe(null);
      expect(document.querySelectorAll('link[href="a2.css"]').length).toBe(1);
      expect(document.body.textContent).toBe('A');
    });

    it('copies a stylesheet that already applies once', async () => {
      shell(pending('B:a', 'fa') + pending('B:b', 'fb'));
      stream(sheet('a2.css', 'a') + '<template for="B:a">A</template>');
      // The parser waits for a stylesheet before it runs the script after it.
      const applied = document.body.querySelector('link');
      Object.defineProperty(applied, 'sheet', {value: {}});
      patch('');
      // The next group arrives while the copy loads.
      patch('<template for="B:b">B</template>');
      expect(hrefs()).toEqual(['a.css', 'a2.css', 'b']);
      expect(document.body.textContent).toBe('fafb');
      await loaded('a2.css');
      expect(applied.parentNode).toBe(null);
      expect(visible()).toBe('AB');
    });
  });

  it('patches without a view transition unless $RV was upgraded', () => {
    let calls = 0;
    document.startViewTransition = () => {
      calls++;
      return {};
    };
    shell(pending('B:a', 'fb'));
    patch('<template for="B:a">done</template>');
    expect(calls).toBe(0);
    expect(visible()).toBe('done');
  });

  describe('upgraded to view transitions', () => {
    let transitions;
    beforeEach(() => {
      transitions = [];
      window.eval(upgradeToViewTransitions);
      window.CSS = {escape: name => name};
      document.fonts = {ready: Promise.resolve()};
      // jsdom has no layout; pretend everything is visible.
      window.Element.prototype.getBoundingClientRect = () => ({
        left: 0,
        top: 0,
        width: 10,
        height: 10,
      });
      document.startViewTransition = options => {
        const transition = {
          ready: Promise.resolve(),
          finished: new Promise(() => {}),
        };
        transitions.push({options, transition});
        return transition;
      };
    });

    const parent =
      '<template for="B:1"><b vt-enter="auto" vt-name="y">[' +
      pending('B:2', 'fb-c') +
      ']</b></template>';
    const child = '<template for="B:2">child</template>';

    function fixture() {
      shell(
        '<div>' +
          pending('B:1', '<i vt-exit="auto" vt-name="x">fb-p</i>') +
          '</div>',
      );
    }

    it('applies per-element names and the whole batch inside one transition', () => {
      fixture();
      stream(parent + child);
      const entering = document.querySelector('template').content.firstChild;
      patch('');
      expect(transitions.length).toBe(1);
      // Names are on the exiting fallback and the entering content before the update.
      expect(document.querySelector('i').style.viewTransitionName).toBe('x');
      expect(entering.style.viewTransitionName).toBe('y');
      transitions[0].options.update();
      expect(visible()).toBe(
        '<div><b vt-enter="auto" vt-name="y" style="view-transition-name: y;">[child]</b></div>',
      );
      expect(document.querySelectorAll('template').length).toBe(0);
    });

    it('batches consecutive groups into one transition', () => {
      fixture();
      window.$RT = window.performance.now();
      stream(parent);
      call();
      stream(child);
      call();
      jest.runOnlyPendingTimers();
      expect(transitions.length).toBe(1);
      transitions[0].options.update();
      expect(document.body.textContent).toContain('[child]');
    });
  });

  it('holds patches until the throttle expires and applies them together', () => {
    shell(pending('B:a', 'fa') + pending('B:b', 'fb'));
    window.$RT = window.performance.now();
    stream('<template for="B:a">A</template>');
    call();
    stream('<template for="B:b">B</template>');
    call();
    jest.advanceTimersByTime(100);
    expect(document.body.textContent).toBe('fafb');
    jest.advanceTimersByTime(300);
    expect(document.body.textContent).toBe('AB');
  });

  it('calls _reactRetry after replacing a range', () => {
    shell(pending('B:a', 'fb'));
    const start = document.body.firstChild;
    let called = 0;
    start._reactRetry = () => {
      called++;
    };
    patch('<template for="B:a">done</template>');
    // $RV schedules _reactRetry on rAF after the replace.
    jest.runOnlyPendingTimers();
    expect(visible()).toBe('done');
    expect(called).toBe(1);
  });
});

// The external runtime can not be called by the stream. Its $RP observes the element
// the stream is appended to, and the server ends each group of patches with an empty
// comment (the sentinel). This runs the source of the instruction set, which reads
// the globals of the page.
describe('$RP of the external runtime', () => {
  const globalNames = [
    'window',
    'document',
    'MutationObserver',
    'requestAnimationFrame',
  ];
  let savedGlobals;
  let window;
  let document;

  beforeEach(() => {
    JSDOM = require('jsdom').JSDOM;
    const jsdom = new JSDOM(
      '<!DOCTYPE html><html><head></head><body></body></html>',
      {runScripts: 'outside-only', pretendToBeVisual: true},
    );
    window = jsdom.window;
    document = window.document;
    savedGlobals = globalNames.map(name => global[name]);
    globalNames.forEach(name => {
      global[name] = name === 'window' ? window : window[name];
    });
    jest.resetModules();
    const instructions = require('react-dom-bindings/src/server/fizz-instruction-set/ReactDOMFizzInstructionSetShared');
    window.$RB = [];
    window.$RV = instructions.revealCompletedBoundaries;
    window.$RPH = instructions.hoistDeclarativePatchStyles;
    window.$RP = instructions.observeDeclarativeBoundaries;
    window.$RT = -1e6;
  });

  afterEach(() => {
    globalNames.forEach((name, i) => {
      global[name] = savedGlobals[i];
    });
  });

  function pending(name, fallback) {
    return (
      '<!--$?--><?start name="' + name + '">' + fallback + '<?end><!--/$-->'
    );
  }

  function stream(html, parent) {
    const template = document.createElement('template');
    template.innerHTML = html;
    (parent || document.body).appendChild(template.content);
  }

  // Lets the MutationObserver deliver, as it does when the parser yields.
  async function parserYields() {
    await Promise.resolve();
    await Promise.resolve();
    jest.runOnlyPendingTimers();
  }

  function visible() {
    return document.body.innerHTML.replace(/<!--[^>]*-->/g, '');
  }

  it('queues the patches before a sentinel once the parser yields', async () => {
    document.body.innerHTML = pending('B:a', 'fa') + pending('B:b', 'fb');
    window.$RP(document.body);
    // B:b is not followed by a sentinel: it may still be parsing.
    stream(
      '<template for="B:a">A</template><!----><template for="B:b">B</template>',
    );
    await parserYields();
    expect(visible()).toBe('Afb<template for="B:b">B</template>');
    stream('<!---->');
    await parserYields();
    expect(visible()).toBe('AB');
  });

  it('queues the patches that were parsed before it was set up', async () => {
    document.body.innerHTML =
      pending('B:a', 'fa') + '<template for="B:a">A</template><!---->';
    window.$RP(document.body);
    jest.runOnlyPendingTimers();
    expect(visible()).toBe('A');
  });

  it('observes the element it is given instead of the body', async () => {
    document.body.innerHTML =
      '<div id="root">' + pending('B:a', 'fa') + '</div>';
    const root = document.getElementById('root');
    // The parent of the instruction that sets it up.
    window.$RP(root);
    stream('<template for="B:a">A</template><!---->', root);
    await parserYields();
    expect(root.textContent).toBe('A');
  });

  it('queues what is left when the document is done', () => {
    document.body.innerHTML =
      '<div id="root">' + pending('B:a', 'fa') + '</div>';
    window.$RP(document.body);
    // Not where the stream is observed, and without a sentinel.
    stream('<template for="B:a">A</template>', document.getElementById('root'));
    document.dispatchEvent(new window.Event('DOMContentLoaded'));
    jest.runOnlyPendingTimers();
    expect(document.getElementById('root').textContent).toBe('A');
  });

  it('waits for the stylesheets in front of a patch', async () => {
    document.body.innerHTML = pending('B:a', 'fa');
    window.$RP(document.body);
    stream(
      '<link rel="stylesheet" href="a.css" data-precedence="a" blocking="render">' +
        '<template for="B:a">A</template><!---->',
    );
    await parserYields();
    const link = document.head.querySelector('link[href="a.css"]');
    expect(link).not.toBe(null);
    expect(document.body.textContent).toBe('fa');
    link.dispatchEvent(new window.Event('load'));
    for (let i = 0; i < 5; i++) {
      await Promise.resolve();
    }
    jest.runOnlyPendingTimers();
    expect(visible()).toBe('A');
  });
});
