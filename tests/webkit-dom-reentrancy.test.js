const { test } = require('node:test');
const assert = require('node:assert/strict');
const { webkit } = require('playwright');

async function withWebKit(run) {
  const browser = await webkit.launch({ headless: true });
  try {
    const page = await browser.newPage();
    await page.goto('about:blank');
    await run(page);
  } finally {
    await browser.close();
  }
}

async function runPagehideReparentCase(page, operation) {
  return page.evaluate(async (operation) => {
    const parent = document.createElement('div');
    const otherParent = document.createElement('div');
    const target = document.createElement('span');
    const reference = document.createElement('span');
    const stranger = document.createElement('span');
    const firstArgument = document.createElement('div');
    const secondArgument = document.createElement('span');
    const frame = document.createElement('iframe');

    parent.append(target, reference);
    otherParent.append(stranger);
    firstArgument.append(frame);

    const frameLoaded = new Promise((resolve) => {
      frame.addEventListener('load', resolve, { once: true });
    });
    document.body.append(parent, otherParent, firstArgument);
    await frameLoaded;

    let pagehideObserved = false;
    frame.contentWindow.addEventListener('pagehide', () => {
      pagehideObserved = true;
      if (operation === 'after')
        otherParent.appendChild(reference);
      else
        otherParent.insertBefore(target, stranger);
    }, { once: true });

    let errorName = null;
    try {
      if (operation === 'after')
        target.after(firstArgument, secondArgument);
      else
        reference.before(firstArgument, secondArgument);
    } catch (error) {
      errorName = error.name;
    }

    let appendAfterFailureSucceeded = false;
    try {
      otherParent.appendChild(document.createElement('i'));
      appendAfterFailureSucceeded = true;
    } catch {
      // A broken sibling chain must not be hidden by this check.
    }

    return {
      operation,
      pagehideObserved,
      errorName,
      targetInOtherParent: target.parentNode === otherParent,
      referenceInOtherParent: reference.parentNode === otherParent,
      targetInOriginalParent: target.parentNode === parent,
      referenceInOriginalParent: reference.parentNode === parent,
      originalParentChildCount: parent.childNodes.length,
      firstArgumentDetached: firstArgument.parentNode === null,
      secondArgumentDetached: secondArgument.parentNode === null,
      appendAfterFailureSucceeded
    };
  }, operation);
}

test('Node.after revalidates its reference sibling after pagehide reentrancy', async () => {
  await withWebKit(async (page) => {
    const result = await runPagehideReparentCase(page, 'after');
    assert.deepEqual(result, {
      operation: 'after',
      pagehideObserved: true,
      errorName: 'NotFoundError',
      targetInOtherParent: false,
      referenceInOtherParent: true,
      targetInOriginalParent: true,
      referenceInOriginalParent: false,
      originalParentChildCount: 1,
      firstArgumentDetached: true,
      secondArgumentDetached: true,
      appendAfterFailureSucceeded: true
    });
  });
});

test('Node.before revalidates its reference sibling after pagehide reentrancy', async () => {
  await withWebKit(async (page) => {
    const result = await runPagehideReparentCase(page, 'before');
    assert.deepEqual(result, {
      operation: 'before',
      pagehideObserved: true,
      errorName: 'NotFoundError',
      targetInOtherParent: true,
      referenceInOtherParent: false,
      targetInOriginalParent: false,
      referenceInOriginalParent: true,
      originalParentChildCount: 1,
      firstArgumentDetached: true,
      secondArgumentDetached: true,
      appendAfterFailureSucceeded: true
    });
  });
});
