// Firebase CLI의 emulators:exec로 실행한다. README의 동기화 통합 시험 참조.
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { createInterface } = require('node:readline');
const path = require('node:path');
const { chromium } = require('playwright-core');

const root = path.join(__dirname, '..');
const task = '연습 발표 준비';
const steps = ['문서 열기', '제목 적기', '자료 고르기'].map((title, i) => ({
  title, description: title + '를 시도해요.', minutes: 2 + i,
  completion_criteria: title + ' 표시를 확인해요.',
}));
const email = 'resume-test@example.test';

async function signIn(page, newAccount) {
  await page.locator('#sync-settings summary').click();
  const popupReady = page.waitForEvent('popup');
  await page.locator('#sync-login').click();
  const popup = await popupReady;
  await popup.waitForFunction(() => typeof window.toggleForm === 'function');
  if (newAccount) {
    await popup.locator('#add-account-button').click();
    await popup.locator('#email-input').fill(email);
    await popup.locator('#sign-in').click();
  } else {
    await popup.getByText(email, { exact: true }).click();
  }
  await page.locator('#sync-account').filter({ hasText: email }).waitFor();
}

async function checkSync(browser, url) {
  const openClient = async viewport => {
    const context = await browser.newContext({ viewport });
    // 공식 웹 SDK가 서비스를 처음 열기 전에 두 로컬 에뮬레이터를 지정한다.
    await context.addInitScript(() => {
      window.__FIREBASE_DEFAULTS__ = { emulatorHosts: {
        auth: '127.0.0.1:9099', firestore: '127.0.0.1:8080',
      } };
    });
    await context.route('**/api/split', route => route.fulfill({
      json: { steps, feedback: '원하는 행동부터 골라 보세요.' },
    }));
    const page = await context.newPage();
    await page.goto(url);
    return page;
  };
  const a = await openClient({ width: 1280, height: 800 });
  const b = await openClient({ width: 390, height: 844 });
  await signIn(a, true);
  await signIn(b, false);
  for (const page of [a, b]) {
    await page.locator('#sync-status').filter({ hasText: '이 계정에는 저장한 행동이 없어요' }).waitFor();
  }
  await a.locator('#task').fill(task);
  await a.locator('#submit').click();
  await a.locator('.resume-save').nth(1).click();
  await b.locator('#sync-status').filter({ hasText: '서버에서 저장한 행동을 확인했어요' }).waitFor();
  const selected = steps[1];
  for (const [selector, expected] of Object.entries({
    '#resume-title': selected.title, '#resume-description': selected.description,
    '#resume-time': `약 ${selected.minutes}분`, '#resume-criterion': selected.completion_criteria,
    '#resume-task': `원래 할 일: ${task}`,
  })) assert.equal(await b.locator(selector).innerText(), expected);
  assert.equal(await b.locator('#resume-complete').isEnabled(), true);
  console.log('PASS A → B: 선택한 카드 전체와 원래 할 일 수신');

  await b.locator('#resume-complete').click();
  await a.locator('#resume-completed').waitFor();
  await b.locator('#resume-completed').waitFor();
  await a.reload();
  await a.locator('#sync-status').filter({ hasText: '서버에서 저장한 행동을 확인했어요' }).waitFor();
  await a.locator('#resume-completed').waitFor();
  for (const page of [a, b]) {
    await page.locator('#open-walk-history').click();
    await page.locator('#walk-chart .walk-count').first().filter({hasText:'1걸음'}).waitFor();
    await page.locator('#close-walk-history').click();
  }
  console.log('PASS B → A: 완료 전파, 새로고침 후 복원, 걸음 수 동기화');

  for (const page of [a, b]) {
    await page.locator('#task').fill(task);
    await page.locator('#submit').click();
    await page.locator('#walk-sync-status').filter({hasText:'동기화했어요'}).waitFor({state:'attached'});
  }
  await Promise.all([a.locator('.completion-actions button').first().click(),
    b.locator('.completion-actions button').first().click()]);
  for (const page of [a, b]) {
    await page.locator('#open-walk-history').click();
    await page.locator('#walk-chart .walk-count').first().filter({hasText:'3걸음'}).waitFor();
    await page.locator('#close-walk-history').click();
  }
  await a.locator('.completion-actions button').filter({hasText:'완료 취소'}).first().click();
  await b.locator('#open-walk-history').click();
  await b.locator('#walk-chart .walk-count').first().filter({hasText:'2걸음'}).waitFor();
  b.once('dialog', dialog => dialog.accept());
  await b.locator('#clear-walk-history').click();
  await a.locator('#open-walk-history').click();
  await a.locator('#walk-chart .walk-count').first().filter({hasText:'0걸음'}).waitFor();
  await a.locator('#close-walk-history').click();
  await b.locator('#close-walk-history').click();
  console.log('PASS A ↔ B: 동시 완료 합산, 완료 취소, 전체 삭제 전파');

  await a.locator('#resume-remove').click();
  await b.locator('#sync-status').filter({ hasText: '이 계정에는 저장한 행동이 없어요' }).waitFor();
  assert.equal(await b.locator('#resume-card').isHidden(), true);
  console.log('PASS A → B: 저장한 행동 삭제 전파');
}

async function main() {
  assert.equal(process.env.FIRESTORE_EMULATOR_HOST, '127.0.0.1:8080');
  assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST, '127.0.0.1:9099');
  const python = process.env.FIRST_STEP_PYTHON || path.join(root, '.venv',
    process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
  const server = spawn(python, [path.join(__dirname, 'sync_server.py')], { stdio: ['ignore', 'pipe', 'inherit'] });
  const output = createInterface({ input: server.stdout });
  let browser;
  try {
    const port = await Promise.race([
      once(output, 'line').then(([line]) => line),
      once(server, 'exit').then(() => { throw Error('시험 서버가 종료됐어요.'); }),
    ]);
    assert.match(port, /^\d+$/);
    browser = await chromium.launch({ channel: process.env.FIRST_STEP_BROWSER || 'chrome' });
    await checkSync(browser, `http://127.0.0.1:${port}`);
  } finally {
    server.kill();
    output.close();
    await browser?.close();
  }
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
