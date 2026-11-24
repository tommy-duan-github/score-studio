import { expect, test, type Page } from '@playwright/test';

function sample() {
  // A short local PCM sample: real sampler playback without the public sample host.
  const frames = 22050;
  const wav = Buffer.alloc(44 + frames * 2);
  wav.write('RIFF', 0);
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(44100, 24);
  wav.writeUInt32LE(88200, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(frames * 2, 40);
  for (let index = 0; index < frames; index += 1) {
    wav.writeInt16LE(Math.round(Math.sin(index * 2 * Math.PI * 440 / 44100) * 1000), 44 + index * 2);
  }
  return wav;
}

async function open(page: Page, flow?: string) {
  await page.route('**/samples/salamander/**', route => route.fulfill({ body: sample(), contentType: 'audio/wav',
    headers: { 'Access-Control-Allow-Origin': '*' } }));
  if (flow) await page.addInitScript(value => localStorage.setItem('score-studio.reading-flow', value), flow);
  await page.goto('/?mock=1');
  await expect(page.locator('.paper svg').first()).toBeVisible({ timeout: 90000 });
}

/** Viewport centre of the first notehead in `scope` that satisfies `where` (x, y, w, h; evaluated in the page). */
async function noteAt(page: Page, scope: string, where: string) {
  return page.evaluate(([scope, where]) => {
    const test = new Function('x', 'y', 'w', 'h', `return ${where}`);
    for (const head of document.querySelectorAll(`${scope} g.note .notehead`)) {
      const box = head.getBoundingClientRect();
      const x = box.left + box.width / 2;
      const y = box.top + box.height / 2;
      if (test(x, y, innerWidth, innerHeight)) return { x, y };
    }
    return null;
  }, [scope, where]);
}

async function playheadX(page: Page, scope: string) {
  return page.locator(`${scope} .playhead`).evaluate(element => element.getBoundingClientRect().left + 1);
}

test.describe('tablet reading mode', () => {
  test.use({ viewport: { width: 820, height: 1180 }, hasTouch: true });

  for (const flow of ['flip', 'horizontal']) test(`${flow}: playback follows pages without flipping back`, async ({ page }) => {
    await open(page, flow);
    await page.getByRole('button', { name: 'Reading mode', exact: true }).click();
    await expect(page.locator('.reading-mode .paper svg').first()).toBeVisible({ timeout: 30000 });
    await page.evaluate(() => {
      const canvas = document.querySelector('.reading-mode .score-canvas')!;
      const log: number[] = (window as unknown as { scrolls: number[] }).scrolls = [];
      const sample = () => {
        log.push(canvas.scrollLeft);
        requestAnimationFrame(sample);
      };
      requestAnimationFrame(sample);
    });
    // Start near the end of page 1, so playback crosses line ends and one page turn.
    await page.locator('.reading-mode .seek-bar').fill('10');
    await page.locator('.reading-mode .play-button').click();
    // Page 2 starts at about 22 s: wait for real playback progress past it, not wall-clock time.
    await expect.poll(() => page.locator('.reading-mode .seek-bar').inputValue().then(Number), { timeout: 60000 })
      .toBeGreaterThan(25);
    const scrolls: number[] = await page.evaluate(() => (window as unknown as { scrolls: number[] }).scrolls);
    expect(scrolls.some((value, index) => index > 0 && value < scrolls[index - 1] - 1)).toBe(false);
    // The playhead is on page 2, and page 2 is fully in view.
    const view = await page.evaluate(() => {
      const head = document.querySelector('.reading-mode .playhead')!.getBoundingClientRect();
      const papers = Array.from(document.querySelectorAll('.reading-mode .paper'), paper => paper.getBoundingClientRect());
      const index = papers.findIndex(box => head.left >= box.left && head.left <= box.right
        && head.top >= box.top && head.bottom <= box.bottom);
      const box = papers[index];
      return { index, visible: !!box && box.left >= -1 && box.right <= innerWidth + 1 };
    });
    expect(view).toEqual({ index: 1, visible: true });
  });

  test('tapping a note in a page-turn zone moves the playhead there', async ({ page }) => {
    await open(page, 'flip');
    await page.getByRole('button', { name: 'Reading mode', exact: true }).click();
    await expect(page.locator('.reading-mode .paper svg').first()).toBeVisible({ timeout: 30000 });
    const target = await noteAt(page, '.reading-mode', 'x > w * .7 && x < w - 20 && y > h * .3 && y < h - 120');
    expect(target).not.toBeNull();
    await page.touchscreen.tap(target!.x, target!.y);
    await expect(page.locator('.reading-mode .playhead')).toBeVisible();
    expect(Math.abs(await playheadX(page, '.reading-mode') - target!.x)).toBeLessThan(3);
    expect(await page.locator('.reading-mode .score-canvas').evaluate(canvas => canvas.scrollLeft)).toBe(0);
    await expect(page.locator('.reading-mode .seek-bar')).not.toHaveValue('0');
    // Away from notes, the same zone still turns the page.
    await page.touchscreen.tap(800, 40);
    await expect.poll(() => page.locator('.reading-mode .score-canvas').evaluate(canvas => canvas.scrollLeft)).toBeGreaterThan(400);
  });
});

test('clicking a note moves the playhead to it, paused or playing', async ({ page }) => {
  await open(page);
  const first = await noteAt(page, '.app-shell .score-canvas', 'y > 400 && y < h - 200 && x > 300');
  expect(first).not.toBeNull();
  await page.mouse.click(first!.x, first!.y);
  await expect(page.locator('.app-shell .playhead')).toBeVisible();
  expect(Math.abs(await playheadX(page, '.app-shell') - first!.x)).toBeLessThan(3);
  expect((await page.locator('.transport-time').textContent())?.startsWith('0:00')).toBe(false);

  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await expect(page.locator('.app-shell g.note.sounding').first()).toBeAttached();
  const later = await noteAt(page, '.app-shell .score-canvas', `y > ${first!.y + 150} && y < h - 100`);
  expect(later).not.toBeNull();
  await page.mouse.click(later!.x, later!.y);
  // The playhead jumps to the clicked note's line and keeps playing from there.
  await expect.poll(() => page.locator('.app-shell .playhead').evaluate((element, target) => {
    const box = element.getBoundingClientRect();
    return box.top <= target.y && box.bottom >= target.y && Math.abs(box.left + 1 - target.x) < 40;
  }, later!)).toBe(true);
  const cued = Number(await page.locator('.app-shell .seek-bar').inputValue());
  await expect.poll(() => page.locator('.app-shell .seek-bar').inputValue().then(Number)).toBeGreaterThan(cued + 0.5);
  await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
});

test.describe('phone, vertical reading', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('a sideways swipe over a note does not seek; a tap does', async ({ page }) => {
    await open(page, 'vertical');
    await page.getByRole('button', { name: 'Reading mode', exact: true }).click();
    await expect(page.locator('.reading-mode .paper svg').first()).toBeVisible({ timeout: 30000 });
    const target = await noteAt(page, '.reading-mode', 'x > 120 && x < w - 120 && y > 300 && y < h - 150');
    expect(target).not.toBeNull();
    const cdp = await page.context().newCDPSession(page);
    const touch = (type: string, x: number) => cdp.send('Input.dispatchTouchEvent', {
      type, touchPoints: type === 'touchEnd' ? [] : [{ x, y: target!.y }] });
    await touch('touchStart', target!.x);
    for (const step of [10, 25, 40, 25, 10, 0]) await touch('touchMove', target!.x + step);
    await touch('touchEnd', target!.x);
    await page.waitForTimeout(300);
    await expect(page.locator('.reading-mode .playhead')).toBeHidden();
    await expect(page.locator('.reading-mode .seek-bar')).toHaveValue('0');
    await page.touchscreen.tap(target!.x, target!.y);
    await expect(page.locator('.reading-mode .playhead')).toBeVisible();
    expect(Math.abs(await playheadX(page, '.reading-mode') - target!.x)).toBeLessThan(3);
  });
});
